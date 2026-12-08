import { beforeAll,beforeEach,afterAll,describe,expect,it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

const user = '00000000-0000-0000-0000-000000000001'
const other = '00000000-0000-0000-0000-000000000002'
let db:PGlite
const migration = (name:string) => readFileSync(new URL(`../../../supabase/migrations/${name}`,import.meta.url),'utf8')
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE anon;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS 'SELECT current_user::text';
    GRANT USAGE ON SCHEMA public,auth TO authenticated,service_role,anon;
    CREATE TABLE generated_plans(user_id uuid PRIMARY KEY,plan_json jsonb);
    CREATE TABLE plan_history(user_id uuid,week_start_date date);
    ALTER TABLE plan_history ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Service role can manage plan history" ON plan_history FOR ALL USING (true) WITH CHECK (true);
    CREATE TABLE training_configs(user_id uuid);
    CREATE TABLE platform_connections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
      platform text DEFAULT 'garmin',garmin_user_id text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),status text DEFAULT 'active');
    CREATE TABLE garmin_webhook_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
      garmin_user_id text,webhook_type text,payload jsonb,created_at timestamptz DEFAULT now(),processed_at timestamptz,error_message text,processed boolean DEFAULT false);
    CREATE TABLE email_deliveries(id uuid DEFAULT gen_random_uuid(),provider_id text);
  `)
  for (const name of ['20260723100000_canonical_data_tables.sql','20260521110000_mobile_api_tables.sql','20260521120000_apple_health_daily_metrics.sql',
    '20261208010000_correctness_sources.sql','20261208040000_ingestion_recovery.sql','20261208130000_reliability_operations.sql']) await db.exec(migration(name))
},30000)
beforeEach(async () => {
  await db.exec('DELETE FROM fitness_recovery_audit; DELETE FROM garmin_webhook_deliveries; DELETE FROM auth.users; DELETE FROM email_deliveries;')
  await db.query('INSERT INTO auth.users VALUES ($1),($2)',[user,other])
})
afterAll(async () => { await db?.close() })
describe('transactional reliability operations',() => {
  it('distinguishes received uploads from completed imports without exposing another user or ignored noise',async () => {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'ours'),($2,'theirs')",[user,other])
    await db.exec("INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,created_at,processing_status) VALUES ('ours','sleep',now(),'pending')")
    await db.exec("INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,processed,processed_at,processing_status) VALUES ('ours','user_metrics',true,now(),'ignored'),('theirs','sleep',true,now(),'processed')")
    const health = (await db.query<{ value:{ pending:number; last_delivery_at:string; last_ingested_at:null } }>('SELECT fitness_user_source_status($1) AS value',[user])).rows[0].value
    expect(health.pending).toBe(1)
    expect(health.last_delivery_at).toBeTruthy()
    expect(health.last_ingested_at).toBeNull()
  })
  it('requires a verified active Garmin owner and commits repaired requeue plus audit together',async () => {
    const id = (await db.query<{ id:string }>("INSERT INTO garmin_webhook_deliveries(garmin_user_id,user_id,webhook_type,processing_status,quarantine_reason,attempts) VALUES ('unknown',$1,'sleep','quarantined','invalid_payload',8) RETURNING id",[user])).rows[0].id
    await expect(db.query("SELECT requeue_fitness_upload('garmin',$1,$2,'Parser repaired')",[id,user])).rejects.toThrow('verified active owner')
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'unknown')",[user])
    await expect(db.query("SELECT requeue_fitness_upload('garmin',$1,$2,'bad')",[id,user])).rejects.toThrow('check constraint')
    expect((await db.query('SELECT processing_status FROM garmin_webhook_deliveries')).rows).toEqual([{ processing_status:'quarantined' }])
    await db.query("SELECT requeue_fitness_upload('garmin',$1,$2,'Parser repaired')",[id,user])
    expect((await db.query('SELECT processing_status,attempts,quarantine_reason FROM garmin_webhook_deliveries')).rows).toEqual([{ processing_status:'pending',attempts:0,quarantine_reason:null }])
    expect((await db.query('SELECT actor_id,action,status FROM fitness_recovery_audit')).rows).toEqual([{ actor_id:user,action:'retry_garmin',status:'succeeded' }])
  })
  it('records direct canonical imports even without a raw webhook acknowledgement, without inventing a delivery timestamp',async () => {
    await db.query("SELECT upsert_fitness_source($1,'garmin','daily',current_date::text,jsonb_build_object('date',current_date::text,'steps',0))",[user])
    const status = (await db.query<{ value:{ last_ingested_at:string; last_delivery_at:null } }>('SELECT fitness_user_source_status($1) AS value',[user])).rows[0].value
    expect(status.last_ingested_at).toBeTruthy()
    expect(status.last_delivery_at).toBeNull()
  })
  it.each(['daily','workout'])('timestamps actual Apple %s processing and clears the time on a real correction',async kind => {
    const table = kind === 'daily' ? 'apple_health_daily_metrics' : 'apple_health_workouts'
    const id = (await db.query<{ id:string }>(kind === 'daily'
      ? 'INSERT INTO apple_health_daily_metrics(user_id,date,steps) VALUES ($1,current_date,100) RETURNING id'
      : "INSERT INTO apple_health_workouts(user_id,source_activity_id,start_time,duration_seconds) VALUES ($1,'workout',now(),100) RETURNING id",[user])).rows[0].id
    await db.query(`UPDATE ${table} SET canonical_processed = true WHERE id = $1`,[id])
    expect((await db.query<{ canonical_processed:boolean; stamped:boolean }>(`SELECT canonical_processed,canonical_processed_at IS NOT NULL AS stamped FROM ${table}`)).rows).toEqual([{ canonical_processed:true,stamped:true }])
    await db.query(`UPDATE ${table} SET canonical_error = NULL WHERE id = $1`,[id])
    expect((await db.query(`SELECT canonical_processed FROM ${table}`)).rows).toEqual([{ canonical_processed:true }])
    await db.query(`UPDATE ${table} SET ${kind === 'daily' ? 'steps = 101' : 'duration_seconds = 101'} WHERE id = $1`,[id])
    expect((await db.query(`SELECT canonical_processed,canonical_processed_at FROM ${table}`)).rows).toEqual([{ canonical_processed:false,canonical_processed_at:null }])
  })
  it('prevents one provider receipt being attributed to multiple deliveries',async () => {
    await db.exec("INSERT INTO email_deliveries(provider_id) VALUES ('receipt')")
    await expect(db.exec("INSERT INTO email_deliveries(provider_id) VALUES ('receipt')")).rejects.toThrow('one_delivery_per_provider_receipt')
  })
  it('keeps recovery controls and audit records service-only',async () => {
    for (const role of ['anon','authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      try {
        await expect(db.query('SELECT fitness_user_source_status($1)',[user])).rejects.toThrow('permission denied')
        await expect(db.query("SELECT requeue_fitness_upload('garmin',$1,$2,'Parser repaired')",[user,user])).rejects.toThrow('permission denied')
        await expect(db.exec('SELECT * FROM fitness_recovery_audit')).rejects.toThrow('permission denied')
      } finally { await db.exec('RESET ROLE') }
    }
  })
})
