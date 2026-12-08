import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

const user = '00000000-0000-0000-0000-000000000001'
const connection = '00000000-0000-0000-0000-000000000002'
const owner = '00000000-0000-0000-0000-000000000003'
const other = '00000000-0000-0000-0000-000000000004'
let db:PGlite
let legacyUpgrade:{ history:unknown[]; deliveries:unknown[] }
const claim = (key:string, id = owner) => db.query<{ acquired:boolean }>('SELECT acquire_fitness_lease($1,$2) AS acquired',[key,id])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);
    CREATE TABLE platform_connections(id UUID PRIMARY KEY,user_id UUID,status TEXT,tokens_encrypted TEXT,iv TEXT,expires_at TIMESTAMPTZ,updated_at TIMESTAMPTZ);
    CREATE TABLE email_history(id UUID DEFAULT gen_random_uuid(),user_id UUID,platform TEXT CHECK (platform IN ('garmin','strava','system')),status TEXT,error_message TEXT,sent_at TIMESTAMPTZ);
    GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;`)
  await db.exec(readFileSync(new URL('../../../supabase/migrations/20261208030000_delivery_and_refresh_claims.sql',import.meta.url),'utf8'))
  await db.query('INSERT INTO auth.users VALUES ($1)',[user])
  await db.query("INSERT INTO email_deliveries(user_id,delivery_key,platform,payload,first_attempt_at) VALUES ($1,'weekly-legacy-key','garmin','{\"html\":\"frozen\"}','2026-12-07T10:00:00Z')",[user])
  await db.query("INSERT INTO email_history(user_id,platform,status,error_message) VALUES ($1,'system','sent','nudge_connect_platform'),($1,'garmin','sent',NULL)",[user])
  await db.exec(readFileSync(new URL('../../../supabase/migrations/20261208120000_unified_email_delivery.sql',import.meta.url),'utf8'))
  legacyUpgrade = {
    history:(await db.query('SELECT platform,message_type FROM email_history ORDER BY platform')).rows,
    deliveries:(await db.query('SELECT delivery_key,payload,message_type FROM email_deliveries')).rows,
  }
},30000)
beforeEach(async () => {
  await db.exec('RESET ROLE; DELETE FROM fitness_operation_leases; DELETE FROM email_deliveries; DELETE FROM email_history; DELETE FROM platform_connections; DELETE FROM auth.users;')
  await db.query('INSERT INTO auth.users VALUES ($1)',[user])
  await db.query("INSERT INTO platform_connections(id,user_id,status,tokens_encrypted,iv) VALUES ($1,$2,'active','original','iv')",[connection,user])
})
afterAll(async () => { await db?.close() })

describe('distributed operation claims', () => {
  it('preserves frozen legacy weekly claims and classifies only explicit old message markers',() => {
    expect(legacyUpgrade.history).toEqual([{ platform:'garmin',message_type:null },{ platform:'system',message_type:'nudge_connect_platform' }])
    expect(legacyUpgrade.deliveries).toEqual([{ delivery_key:'weekly-legacy-key',payload:{ html:'frozen' },message_type:'weekly' }])
  })
  it('permits independent pending lifecycle messages but only one pending training plan',async () => {
    for (const type of ['weekly','welcome','nudge_connect_platform'])
      await db.query("INSERT INTO email_deliveries(user_id,delivery_key,platform,message_type,payload) VALUES ($1,$2,'garmin',$2,'{}')",[user,type])
    await expect(db.query("INSERT INTO email_deliveries(user_id,delivery_key,platform,message_type) VALUES ($1,'first','garmin','first_week')",[user])).rejects.toThrow('one_pending_email_per_scope')
    expect((await db.query('SELECT id FROM email_deliveries')).rows).toHaveLength(3)
  })
  it('requires the matching message-scoped lease and records its receipt/history atomically once',async () => {
    await claim(`email:${user}`)
    const row = (await db.query<{ id:string }>("INSERT INTO email_deliveries(user_id,delivery_key,platform,message_type,payload) VALUES ($1,'welcome','system','welcome','{}') RETURNING id",[user])).rows[0]
    await expect(db.query('SELECT complete_fitness_email($1,$2,$3)',[row.id,owner,'receipt'])).rejects.toThrow('lease expired or replaced')
    await claim(`email:welcome:${user}`)
    for (let i=0;i<2;i++) await db.query('SELECT complete_fitness_email($1,$2,$3)',[row.id,owner,'receipt'])
    expect((await db.query('SELECT message_type,status FROM email_history')).rows).toEqual([{ message_type:'welcome',status:'sent' }])
    expect((await db.query('SELECT payload FROM email_deliveries')).rows).toEqual([{ payload:null }])
  })
  it('grants one owner, permits expiry takeover, and fences stale owners', async () => {
    const key = `oauth:${connection}`
    const outcomes = await Promise.all([claim(key),claim(key,other)])
    expect(outcomes.map(result => result.rows[0].acquired)).toEqual([true,false])
    await db.query("UPDATE fitness_operation_leases SET expires_at = now() - interval '1 minute' WHERE key = $1",[key])
    expect((await claim(key,other)).rows[0].acquired).toBe(true)
    await db.query('SELECT release_fitness_lease($1,$2)',[key,owner])
    expect((await claim(key)).rows[0].acquired).toBe(false)
    await expect(db.query('SELECT save_refreshed_fitness_tokens($1,$2,$3,$4,$5,$6,now())',[connection,user,owner,'original','stale','iv'])).rejects.toThrow('lease expired or replaced')
  })
  it('rejects credentials from a refresh that raced a reconnect or disconnect', async () => {
    await claim(`oauth:${connection}`)
    await db.query("UPDATE platform_connections SET tokens_encrypted = 'reconnected' WHERE id = $1",[connection])
    await expect(db.query('SELECT save_refreshed_fitness_tokens($1,$2,$3,$4,$5,$6,now())',[connection,user,owner,'original','rotated','iv'])).rejects.toThrow('connection changed')
    expect((await db.query('SELECT tokens_encrypted FROM platform_connections')).rows).toEqual([{ tokens_encrypted:'reconnected' }])
  })
  it('commits the provider receipt and history together exactly once, then removes the health payload', async () => {
    await claim(`email:${user}`)
    const result = await db.query<{ id:string }>("INSERT INTO email_deliveries(user_id,delivery_key,platform,payload) VALUES ($1,'weekly-key','garmin','{}') RETURNING id",[user])
    for (let i=0;i<2;i++) await db.query('SELECT complete_fitness_email($1,$2,$3)',[result.rows[0].id,owner,'receipt'])
    expect((await db.query('SELECT status,provider_id,payload FROM email_deliveries')).rows).toEqual([{ status:'sent',provider_id:'receipt',payload:null }])
    expect((await db.query('SELECT status FROM email_history')).rows).toEqual([{ status:'sent' }])
  })
  it('rolls back acceptance when history fails so retry retains the same frozen payload', async () => {
    await claim(`email:${user}`)
    const result = await db.query<{ id:string }>("INSERT INTO email_deliveries(user_id,delivery_key,platform,payload) VALUES ($1,'weekly-key','invalid','{}') RETURNING id",[user])
    await expect(db.query('SELECT complete_fitness_email($1,$2,$3)',[result.rows[0].id,owner,'receipt'])).rejects.toThrow('check constraint')
    expect((await db.query('SELECT status,payload FROM email_deliveries')).rows).toEqual([{ status:'pending',payload:{} }])
    expect((await db.query('SELECT id FROM email_history')).rows).toEqual([])
  })
  it('does not expose leases, health payloads, or claim functions to authenticated clients', async () => {
    await db.exec('SET ROLE authenticated')
    await expect(db.query("SELECT acquire_fitness_lease('email:other',$1)",[owner])).rejects.toThrow('permission denied')
    await expect(db.query('SELECT * FROM email_deliveries')).rejects.toThrow('permission denied')
    await expect(db.query('SELECT * FROM fitness_operation_leases')).rejects.toThrow('permission denied')
  })
})
