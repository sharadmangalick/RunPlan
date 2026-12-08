import { beforeAll,beforeEach,afterAll,describe,expect,it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

const user = '00000000-0000-0000-0000-000000000001',owner = '00000000-0000-0000-0000-000000000002'
let db:PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); INSERT INTO auth.users VALUES ('${user}');
    CREATE TABLE email_history(id uuid DEFAULT gen_random_uuid(),user_id uuid,platform text,status text,error_message text,sent_at timestamptz DEFAULT now());
    GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;`)
  for (const name of ['20261208030000_delivery_and_refresh_claims.sql','20261208120000_unified_email_delivery.sql','20261208140000_scheduler_and_transport.sql'])
    await db.exec(readFileSync(new URL(`../../../supabase/migrations/${name}`,import.meta.url),'utf8'))
  await db.exec(`CREATE SCHEMA vault; CREATE SCHEMA net; CREATE SCHEMA cron;
    CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,secret text);
    CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret AS decrypted_secret FROM vault.secrets;
    CREATE FUNCTION vault.create_secret(value text,key text) RETURNS uuid LANGUAGE sql AS 'INSERT INTO vault.secrets(name,secret) VALUES (key,value) RETURNING id';
    CREATE FUNCTION vault.update_secret(key uuid,value text) RETURNS void LANGUAGE sql AS 'UPDATE vault.secrets SET secret=value WHERE id=key';
    CREATE TABLE net.http_request_queue(id bigserial,url text,headers jsonb);
    CREATE FUNCTION net.http_get(url text,headers jsonb,timeout_milliseconds int) RETURNS bigint LANGUAGE sql AS 'INSERT INTO net.http_request_queue(url,headers) VALUES (url,headers) RETURNING id';
    CREATE TABLE cron.job(jobid bigserial,jobname text,schedule text,command text,active boolean DEFAULT true);
    CREATE TABLE cron.job_run_details(jobid bigint,runid bigserial,status text,start_time timestamptz,end_time timestamptz);
    CREATE FUNCTION cron.schedule(name text,expression text,command text) RETURNS bigint LANGUAGE sql AS 'INSERT INTO cron.job(jobname,schedule,command) VALUES (name,expression,command) RETURNING jobid';
    CREATE FUNCTION cron.unschedule(id bigint) RETURNS boolean LANGUAGE sql AS 'DELETE FROM cron.job WHERE jobid=id RETURNING true';`)
  const independent = readFileSync(new URL('../../../supabase/migrations/20261208150000_independent_scheduler.sql',import.meta.url),'utf8')
  await db.exec(independent.split('\n').filter(line => !line.startsWith('CREATE EXTENSION')).join('\n'))
  await db.exec(`CREATE SCHEMA extensions;
    CREATE TYPE extensions.http_header AS (field text,value text);
    CREATE TYPE extensions.http_request AS (method text,uri text,headers extensions.http_header[],content_type text,content text);
    CREATE FUNCTION extensions.http_header(field text,value text) RETURNS extensions.http_header LANGUAGE sql AS 'SELECT ROW(field,value)::extensions.http_header';
    CREATE FUNCTION extensions.http_set_curlopt(name text,value text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE TABLE test_http_calls(url text,headers jsonb);
    CREATE FUNCTION extensions.http(request extensions.http_request) RETURNS TABLE(status int) LANGUAGE plpgsql AS $$ BEGIN
      INSERT INTO test_http_calls SELECT request.uri,(SELECT jsonb_object_agg(field,value) FROM unnest(request.headers));
      RETURN QUERY SELECT 200;
    END $$;`)
  for (const name of ['20261208160000_automation_status.sql','20261208170000_private_scheduler_requests.sql','20261208190000_reconciliation_scheduler.sql'])
    await db.exec(readFileSync(new URL(`../../../supabase/migrations/${name}`,import.meta.url),'utf8').split('\n').filter(line => !line.startsWith('CREATE EXTENSION')).join('\n'))
},30000)
beforeEach(async () => {
  await db.exec(`TRUNCATE email_provider_events,email_suppressions,email_deliveries,email_history,fitness_operation_leases,fitness_scheduler_runs,fitness_scheduler_incidents,vault.secrets,net.http_request_queue,cron.job,test_http_calls;
    UPDATE fitness_automation_config SET enabled = true,enabled_at = now() - interval '2 hours';`)
})
afterAll(async () => { await db?.close() })
async function claim() {
  const { rows } = await db.query<{ id:string }>(`INSERT INTO email_deliveries(user_id,delivery_key,platform,payload) VALUES ($1,'weekly:user:date','garmin','{"to":"Runner@example.com","from":"sender","subject":"plan","text":"frozen"}') RETURNING id`,[user])
  await db.query("SELECT acquire_fitness_lease($1,$2)",[`email:${user}`,owner])
  return rows[0].id
}
const event = (id:string,type:string,date = '2026-12-08T10:00:00Z') => db.query('SELECT record_fitness_email_event($1,$2,$3,$4,$5)',[id,'receipt','runner@example.com',type,date])
describe('scheduler and transport database invariants',() => {
  it('monitors eight component/clock pairs with a deployment grace period for reconciliation only',async () => {
    const read = async () => (await db.query<{ value:{ components:Array<{ component:string;overdue:boolean }> } }>('SELECT fitness_scheduler_health_v2() AS value')).rows[0].value.components
    expect(await read()).toHaveLength(8)
    expect((await read()).filter(row => !row.overdue).map(row => row.component)).toEqual(['reconciliation','reconciliation'])
    await db.exec("UPDATE fitness_automation_config SET reconciliation_enabled_at = now() - interval '2 hours'")
    expect((await read()).every(row => row.overdue)).toBe(true)
  })
  it('provisions an independent clock with encrypted-store references, an explicit kill switch and mail-free diagnostics',async () => {
    await db.query('SELECT configure_fitness_automation($1,$2,false)',['test scheduler secret','whsec_test'])
    expect((await db.query('SELECT * FROM cron.job')).rows).toHaveLength(0)
    await db.query('SELECT configure_fitness_automation(null,null,true)')
    await db.query('SELECT configure_fitness_automation(null,null,true)')
    expect((await db.query('SELECT * FROM cron.job')).rows).toHaveLength(5)
    await db.query("SELECT invoke_fitness_job('ingestion')")
    const requests = (await db.query<{ url:string; headers:Record<string,string> }>('SELECT url,headers FROM test_http_calls')).rows
    expect(requests).toEqual([{ url:'https://www.runplan.fun/api/cron/process-garmin-webhooks',headers:{ Authorization:'Bearer test scheduler secret','X-Fitness-Scheduler':'supabase' } }])
    await db.query("SELECT invoke_fitness_job('reconciliation')")
    expect((await db.query('SELECT url FROM test_http_calls ORDER BY url')).rows).toContainEqual({ url:'https://www.runplan.fun/api/cron/reconcile-fitness' })
    await db.query('SELECT configure_fitness_automation(null,null,false)')
    await db.query("SELECT invoke_fitness_job('weekly_email')")
    expect((await db.query('SELECT * FROM test_http_calls')).rows).toHaveLength(2)
    expect((await db.query('SELECT * FROM net.http_request_queue')).rows).toHaveLength(0)
    expect((await db.query('SELECT * FROM cron.job')).rows).toHaveLength(0)
  })
  it('distinguishes worker success from a start, failure, manual run and the other clock',async () => {
    await db.exec("INSERT INTO fitness_scheduler_runs(component,source,status,completed_at) VALUES ('ingestion','github','succeeded',now()),('weekly_email','github','running',null),('email_recovery','github','failed',now()),('weekly_email','manual','succeeded',now())")
    const health = (await db.query<{ health:{ components:Array<{ component:string; source:string; overdue:boolean }> } }>('SELECT fitness_scheduler_health() AS health')).rows[0].health
    expect(health.components.filter(item => !item.overdue)).toEqual([expect.objectContaining({ component:'ingestion',source:'github' })])
  })
  it('uses an enablement grace window and keeps incident alerts deduplicated until recovery',async () => {
    await db.exec('UPDATE fitness_automation_config SET enabled_at = now()')
    const h = (await db.query<{ h:{ components:Array<{ overdue:boolean }> } }>('SELECT fitness_scheduler_health() h')).rows[0].h
    expect(h.components.every(item => !item.overdue)).toBe(true)
    const first = (await db.query<{ id:string }>('SELECT fitness_scheduler_incident(true) id')).rows[0].id
    expect((await db.query<{ id:string }>('SELECT fitness_scheduler_incident(true) id')).rows[0].id).toBe(first)
    await db.query('SELECT fitness_scheduler_incident(false)')
    expect((await db.query<{ id:string }>('SELECT fitness_scheduler_incident(true) id')).rows[0].id).not.toBe(first)
  })
  it('handles a webhook arriving before receipt completion and deduplicates replayed events',async () => {
    const id = await claim()
    await event('delivered','email.delivered')
    await event('delivered','email.delivered')
    await db.query('SELECT complete_fitness_email($1,$2,$3)',[id,owner,'receipt'])
    const row = (await db.query<{ provider_status:string; payload:null; recipient_email:string }>('SELECT provider_status,payload,recipient_email FROM email_deliveries')).rows[0]
    expect(row).toEqual({ provider_status:'delivered',payload:null,recipient_email:'runner@example.com' })
    expect((await db.query<{ n:number }>('SELECT count(*)::int n FROM email_provider_events')).rows[0].n).toBe(1)
  })
  it('blocks new and frozen sends after a permanent bounce, without changing preferences or inventing a sent receipt',async () => {
    const id = await claim()
    await event('bounce','email.bounced')
    expect((await db.query<{ allowed:boolean }>('SELECT prepare_fitness_email_send($1,$2) allowed',[id,owner])).rows[0].allowed).toBe(false)
    expect((await db.query('SELECT status,payload FROM email_deliveries')).rows[0]).toEqual({ status:'suppressed',payload:null })
    expect((await db.query<{ n:number }>('SELECT count(*)::int n FROM email_history')).rows[0].n).toBe(0)
  })
  it('never clears a complaint with an out-of-order delivery event, and delays alone do not suppress',async () => {
    const id = await claim()
    await event('delay','email.delivery_delayed')
    expect((await db.query<{ allowed:boolean }>('SELECT prepare_fitness_email_send($1,$2) allowed',[id,owner])).rows[0].allowed).toBe(true)
    await db.query('SELECT complete_fitness_email($1,$2,$3)',[id,owner,'receipt'])
    await event('complaint','email.complained','2026-12-08T12:00:00Z')
    await event('late-delivered','email.delivered','2026-12-08T11:00:00Z')
    expect((await db.query('SELECT provider_status FROM email_deliveries')).rows[0]).toEqual({ provider_status:'complained' })
    expect((await db.query('SELECT reason FROM email_suppressions')).rows[0]).toEqual({ reason:'email.complained' })
  })
  it('rejects expired leases and denies client access to operational tables and functions',async () => {
    const id = await claim()
    await db.exec("UPDATE fitness_operation_leases SET expires_at = now() - interval '1 minute'")
    await expect(db.query('SELECT prepare_fitness_email_send($1,$2)',[id,owner])).rejects.toThrow('lease expired')
    for (const role of ['anon','authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      try {
        await expect(db.query('SELECT * FROM email_suppressions')).rejects.toThrow('permission denied')
        await expect(db.query('SELECT fitness_scheduler_health()')).rejects.toThrow('permission denied')
        await expect(db.query("SELECT record_fitness_email_event('x','y','a@b','email.bounced',now())")).rejects.toThrow('permission denied')
      } finally { await db.exec('RESET ROLE') }
    }
  })
})
