import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

const uid = '00000000-0000-0000-0000-000000000001'
let db: PGlite
const migration = (name: string) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8')
const activity = { activity_type: 'run', start_time: '2026-01-01T10:00:00Z', duration_seconds: 1800, distance_meters: 5000 }
async function ingest(provider: string, id: string, data = {}, kind = 'activity', user = uid) {
  const result = await db.query<{ result: { action: string } }>('SELECT public.upsert_fitness_source($1,$2,$3,$4,$5::jsonb) AS result', [user, provider, kind, id, JSON.stringify(kind === 'activity' ? { ...activity, ...data } : data)])
  return result.rows[0].result
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE anon;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS 'SELECT current_user::text';
    GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role, anon;
    CREATE TABLE public.generated_plans(user_id uuid PRIMARY KEY, plan_json jsonb);
    CREATE TABLE public.plan_history(user_id uuid, week_start_date date);
    CREATE TABLE public.training_configs(user_id uuid);
    CREATE TABLE public.platform_connections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,platform text DEFAULT 'garmin',garmin_user_id text,expires_at timestamptz,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),status text DEFAULT 'active' CONSTRAINT platform_connections_status_check CHECK (status IN ('active','expired','error')));
    CREATE TABLE public.garmin_webhook_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,garmin_user_id text,webhook_type text,payload jsonb,created_at timestamptz DEFAULT now(),processed_at timestamptz,error_message text,processed boolean DEFAULT false);
  `)
  await db.exec(migration('20260723100000_canonical_data_tables.sql'))
  await db.exec(migration('20260521110000_mobile_api_tables.sql'))
  await db.exec(migration('20260521120000_apple_health_daily_metrics.sql'))
  await db.exec('ALTER TABLE public.plan_history ENABLE ROW LEVEL SECURITY; CREATE POLICY "Service role can manage plan history" ON public.plan_history FOR ALL USING (true) WITH CHECK (true)')
  await db.exec(migration('20261208010000_correctness_sources.sql'))
  await db.exec(migration('20261208020000_connection_deregistration_status.sql'))
  await db.exec(migration('20261208040000_ingestion_recovery.sql'))
  await db.exec(migration('20261208050000_source_health.sql'))
  await db.exec(migration('20261208060000_unavailable_stress_samples.sql'))
  await db.exec(migration('20261208070000_bounded_garmin_queue.sql'))
  await db.exec(migration('20261208080000_targeted_stress_classification.sql'))
  await db.exec(migration('20261208090000_strava_sync_health.sql'))
  await db.exec(migration('20261208180000_durable_dataset_sync.sql'))
  await db.exec(migration('20261208200000_dataset_sync_health.sql'))
  await db.exec(migration('20261208210000_sync_failure_diagnostics.sql'))
  await db.exec(migration('20261208220000_classified_provider_failures.sql'))
}, 30000)
beforeEach(async () => {
  await db.exec('DELETE FROM public.garmin_webhook_deliveries; DELETE FROM auth.users; DELETE FROM public.fitness_data_state; DELETE FROM public.generated_plans;')
  await db.query('INSERT INTO auth.users VALUES ($1)', [uid])
})
afterAll(async () => { await db?.close() })

describe('transactional canonical sources', () => {
  it('repairs only verified processed daily RHR fields, retaining measurement times, other fields and newer corrections',async () => {
    const dates = (await db.query<{ today:string;yesterday:string;pending:string }>("SELECT current_date::text AS today,(current_date-1)::text AS yesterday,(current_date-2)::text AS pending")).rows[0]
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'rhr-verified')",[uid])
    await ingest('garmin',dates.today,{ date:dates.today,resting_hr:80,resting_hr_estimated:true,steps:9000 },'daily')
    await ingest('garmin',dates.yesterday,{ date:dates.yesterday,resting_hr:54,resting_hr_estimated:false },'daily')
    for (const [date,routing,processed] of [[dates.today,'rhr-verified',true],[dates.yesterday,'rhr-verified',true],[dates.pending,'rhr-verified',false],[dates.pending,'wrong-owner',true]] as const) {
      await db.query("INSERT INTO garmin_webhook_deliveries(user_id,garmin_user_id,webhook_type,payload,processed,processing_status,created_at) VALUES ($1,$2,'daily_summary',$3::jsonb,$4,$5,now()-interval '2 hours')",[uid,routing,JSON.stringify({ calendarDate:date,restingHeartRateInBeatsPerMinute:52 }),processed,processed ? 'processed' : 'pending'])
    }
    await db.exec(migration('20261208230000_reported_garmin_resting_hr.sql'))
    expect((await db.query('SELECT date::text,resting_hr,steps,field_provenance->\'resting_hr\'->>\'estimated\' AS estimated FROM canonical_daily_metrics ORDER BY date DESC')).rows).toEqual([
      { date:dates.today,resting_hr:52,steps:9000,estimated:'false' },{ date:dates.yesterday,resting_hr:54,steps:null,estimated:'false' },
    ])
    expect((await db.query("SELECT (field_provenance->'resting_hr'->>'observed_at')::timestamptz < now()-interval '1 hour' AS original_time FROM canonical_daily_metrics WHERE date = current_date")).rows).toEqual([{ original_time:true }])
    const revision = (await db.query('SELECT revision FROM fitness_data_state')).rows
    await db.exec(migration('20261208230000_reported_garmin_resting_hr.sql'))
    expect((await db.query('SELECT revision FROM fitness_data_state')).rows).toEqual(revision)
    expect((await db.query('SELECT count(*)::int AS pending FROM garmin_webhook_deliveries WHERE NOT processed')).rows).toEqual([{ pending:1 }])
  })
  async function claimSync(owner = '00000000-0000-0000-0000-000000000002',mode = 'foreground') {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) SELECT $1,'sync-garmin' WHERE NOT EXISTS (SELECT 1 FROM platform_connections WHERE user_id = $1)",[uid])
    return (await db.query<{ id:string;owner:string }>('SELECT id,owner FROM claim_fitness_sync($1,$2,$3)',[uid,owner,mode])).rows[0]
  }
  async function commitWindow(job:{ id:string;owner:string | null },records:unknown[],dataset = 'activities',history = false,offset = 0) {
    const start = history ? 35-offset : 1,end = history ? 34-offset : 0
    return db.query(`SELECT commit_fitness_sync_window($1,$2,$3,$4,
      (SELECT started_at - make_interval(days => $5) FROM fitness_sync_jobs WHERE id = $1),
      (SELECT started_at - make_interval(days => $6) FROM fitness_sync_jobs WHERE id = $1),$7::jsonb)`,[job.id,job.owner,dataset,history ? 'history' : 'live',start,end,JSON.stringify(records)])
  }
  it('joins dashboard/email callers to one durable job and coalesces recently completed results',async () => {
    const first = await claimSync(),joined = await claimSync('00000000-0000-0000-0000-000000000003')
    expect(joined).toEqual(first)
    await db.query('SELECT finish_fitness_sync($1,$2,true,false)',[first.id,first.owner])
    expect(await claimSync('00000000-0000-0000-0000-000000000004')).toEqual(first)
    expect((await db.query('SELECT id FROM fitness_sync_jobs')).rows).toHaveLength(1)
  })
  it('commits sibling datasets independently and never invents calendar coverage from successful empty uploads',async () => {
    const job = await claimSync()
    await commitWindow(job,[],'sleep')
    await db.query(`SELECT fail_fitness_sync_window($1,$2,'activities','live',now()-interval '1 day',now(),'forbidden',true,3600)`,[job.id,job.owner])
    expect((await db.query('SELECT dataset,pull_status,pull_error FROM fitness_dataset_sync ORDER BY dataset')).rows).toEqual([
      { dataset:'activities',pull_status:'push_only',pull_error:'forbidden' },{ dataset:'daily',pull_status:'unknown',pull_error:null },{ dataset:'sleep',pull_status:'pulled',pull_error:null },
    ])
    expect((await db.query('SELECT * FROM fitness_sync_coverage')).rows).toEqual([])
    expect((await db.query('SELECT * FROM canonical_activities')).rows).toEqual([])
  })
  it('rolls back a whole dataset window including its checkpoint when one canonical record is invalid',async () => {
    const job = await claimSync()
    await expect(commitWindow(job,[{ source_id:'good',data:activity },{ source_id:'invalid',data:{ ...activity,duration_seconds:-1 } }])).rejects.toThrow()
    expect((await db.query('SELECT * FROM canonical_activities')).rows).toEqual([])
    expect((await db.query('SELECT live_cursor,last_success_at FROM fitness_dataset_sync WHERE dataset = \'activities\'')).rows).toEqual([{ live_cursor:null,last_success_at:null }])
    expect((await db.query('SELECT * FROM fitness_sync_windows')).rows).toEqual([])
  })
  it('retains failed historical checkpoints, rejects skipped windows, and safely replays committed windows',async () => {
    const job = await claimSync(undefined,'reconcile')
    await expect(commitWindow(job,[{ source_id:'invalid',data:{ ...activity,duration_seconds:-1 } }],'activities',true)).rejects.toThrow()
    expect((await db.query("SELECT reconcile_cursor FROM fitness_dataset_sync WHERE dataset = 'activities'")).rows).toEqual([{ reconcile_cursor:null }])
    await commitWindow(job,[],'activities',true)
    await commitWindow(job,[],'activities',true)
    await expect(commitWindow(job,[],'activities',true,2)).rejects.toThrow('cannot skip a window')
    await commitWindow(job,[],'activities',true,1)
    expect((await db.query('SELECT * FROM fitness_sync_windows')).rows).toHaveLength(2)
  })
  it('does not let historical pull replay overwrite a newer pushed correction',async () => {
    await ingest('garmin','corrected',{ distance_meters:7000 })
    const job = await claimSync(undefined,'reconcile')
    await commitWindow(job,[{ source_id:'corrected',data:activity }],'activities',true)
    expect((await db.query('SELECT distance_meters FROM canonical_activities')).rows).toEqual([{ distance_meters:7000 }])
  })
  it('fences expired owners, null ownership and changed Garmin identities before any canonical write',async () => {
    const job = await claimSync()
    await expect(commitWindow({ ...job,owner:null },[])).rejects.toThrow('ownership expired')
    await db.query("UPDATE platform_connections SET garmin_user_id = 'replacement' WHERE user_id = $1",[uid])
    await expect(commitWindow(job,[])).rejects.toThrow('routing changed')
    const replacement = await claimSync('00000000-0000-0000-0000-000000000005')
    expect(replacement.id).not.toBe(job.id)
    await db.query("UPDATE fitness_sync_jobs SET expires_at = now() - interval '1 second' WHERE id = $1",[replacement.id])
    await expect(commitWindow(replacement,[])).rejects.toThrow('ownership expired')
    expect((await db.query('SELECT * FROM canonical_activities')).rows).toEqual([])
  })
  it('fences a same-identity reconnect without treating ordinary token refresh as a new connection',async () => {
    const job = await claimSync()
    await db.query('UPDATE platform_connections SET sync_generation = gen_random_uuid() WHERE user_id = $1',[uid])
    await expect(commitWindow(job,[])).rejects.toThrow('routing changed')
    const replacement = await claimSync('00000000-0000-0000-0000-000000000006')
    expect(replacement.id).not.toBe(job.id)
    await commitWindow(replacement,[])
  })
  it('stops automatic retries at the bound, excludes stale feeds, and keeps sync state private',async () => {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'active-feed')",[uid])
    expect((await db.query('SELECT * FROM fitness_reconciliation_due(2)')).rows).toEqual([])
    await db.exec("INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,payload) VALUES ('active-feed','sleep','{}')")
    expect((await db.query('SELECT * FROM fitness_reconciliation_due(2)')).rows).toEqual([{ user_id:uid }])
    const job = await claimSync()
    await db.exec("UPDATE fitness_sync_jobs SET started_at = now()-interval '1 hour',status = 'failed'; UPDATE fitness_dataset_sync SET pull_failures = 8,reconcile_failures = 8")
    expect((await db.query('SELECT * FROM fitness_reconciliation_due(2)')).rows).toEqual([])
    for (const role of ['anon','authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      try {
        await expect(db.query('SELECT * FROM fitness_sync_jobs')).rejects.toThrow('permission denied')
        await expect(db.query('SELECT fitness_user_sync_status($1)',[uid])).rejects.toThrow('permission denied')
        await expect(db.query('SELECT finish_fitness_sync($1,$2,true,false)',[job.id,job.owner])).rejects.toThrow('permission denied')
      } finally { await db.exec('RESET ROLE') }
    }
  })
  it('alerts on failed data types but excludes state belonging to a replaced connection generation',async () => {
    await claimSync()
    await db.exec("UPDATE fitness_dataset_sync SET pull_status = 'failed' WHERE dataset = 'activities'")
    expect((await db.query('SELECT fitness_dataset_sync_health() AS value')).rows).toEqual([{ value:{ failed_syncs:1,paused_datasets:0 } }])
    await db.exec('UPDATE platform_connections SET sync_generation = gen_random_uuid()')
    expect((await db.query('SELECT fitness_dataset_sync_health() AS value')).rows).toEqual([{ value:{ failed_syncs:0,paused_datasets:0 } }])
  })
  it('keeps long-expired credentials outside automatic repair and persists only classified, owner-fenced error codes',async () => {
    const job = await claimSync()
    await db.query("SELECT note_fitness_sync_error($1,$2,'identity_mismatch')",[job.id,job.owner])
    expect((await db.query('SELECT error_code FROM fitness_sync_jobs')).rows).toEqual([{ error_code:'identity_mismatch' }])
    await expect(db.query("SELECT note_fitness_sync_error($1,$2,'private provider payload')",[job.id,job.owner])).rejects.toThrow('Invalid safe sync error code')
    await db.query("SELECT note_fitness_sync_error($1,$2,'provider_http_400_invalid_pull_token')",[job.id,job.owner])
    expect((await db.query('SELECT error_code FROM fitness_sync_jobs')).rows).toEqual([{ error_code:'provider_http_400_invalid_pull_token' }])
    await expect(db.query("SELECT note_fitness_sync_error($1,$2,'provider_http_400_private_payload')",[job.id,job.owner])).rejects.toThrow('Invalid safe sync error code')
    await expect(db.query("SELECT note_fitness_sync_error($1,gen_random_uuid(),'provider_http_400')",[job.id])).rejects.toThrow()
    await db.exec("UPDATE fitness_sync_jobs SET started_at = now()-interval '1 hour',status = 'failed'; UPDATE platform_connections SET expires_at = now()-interval '90 days',updated_at = now()-interval '90 days'; INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,payload) VALUES ('sync-garmin','sleep','{}')")
    expect((await db.query('SELECT * FROM fitness_reconciliation_due(2)')).rows).toEqual([])
  })
  it('retires Strava without deleting accounts, goals or historical measurements and fences old writers',async () => {
    await db.exec('BEGIN')
    try {
      await db.exec("CREATE TABLE user_profiles(id uuid PRIMARY KEY,preferred_platform text); CREATE TABLE email_deliveries(id uuid DEFAULT gen_random_uuid(),platform text,status text)")
      await db.query("INSERT INTO user_profiles VALUES ($1,'strava')",[uid])
      await db.query('INSERT INTO training_configs VALUES ($1)',[uid])
      await db.query("INSERT INTO platform_connections(user_id,platform) VALUES ($1,'strava')",[uid])
      await db.exec("INSERT INTO email_deliveries(platform,status) VALUES ('strava','sent')")
      await ingest('strava','historical-run')
      await db.exec(migration('20261208100000_retire_strava.sql'))
      expect((await db.query('SELECT platform,status FROM platform_connections')).rows).toEqual([{ platform:'strava',status:'deregistered' }])
      expect((await db.query("SELECT preferred_platform,strava_retired_at IS NOT NULL AS retired FROM user_profiles")).rows).toEqual([{ preferred_platform:'garmin',retired:true }])
      expect((await db.query('SELECT id FROM canonical_activities')).rows).toHaveLength(1)
      expect((await db.query('SELECT user_id FROM training_configs')).rows).toHaveLength(1)
      expect((await db.query('SELECT id FROM email_deliveries')).rows).toHaveLength(1)
      expect((await db.query("SELECT has_function_privilege('service_role','begin_strava_sync(uuid,boolean)','EXECUTE') AS allowed")).rows).toEqual([{ allowed:false }])
      for (const sql of ["INSERT INTO platform_connections(platform) VALUES ('strava')","UPDATE platform_connections SET status = 'active' WHERE platform = 'strava'","INSERT INTO email_deliveries(platform,status) VALUES ('strava','pending')"]) {
        await db.exec('SAVEPOINT retired_writer')
        await expect(db.exec(sql)).rejects.toThrow('check constraint')
        await db.exec('ROLLBACK TO retired_writer')
      }
      await db.exec("DELETE FROM platform_connections WHERE platform = 'strava'")
      await db.exec(migration('20261208110000_remove_retired_strava_sync.sql'))
      expect((await db.query("SELECT to_regclass('fitness_provider_syncs') IS NULL AS removed")).rows).toEqual([{ removed:true }])
      expect((await db.query("SELECT to_regprocedure('begin_strava_sync(uuid,boolean)') IS NULL AS removed")).rows).toEqual([{ removed:true }])
      expect((await db.query("SELECT has_function_privilege('authenticated','fitness_ingestion_health()','EXECUTE') AS allowed")).rows).toEqual([{ allowed:false }])
      expect((await db.query("SELECT count(*)::int AS count FROM pg_trigger WHERE tgname = 'fitness_coverage_revision'")).rows).toEqual([{ count:1 }])
      expect((await db.query<{ health:{ sources:unknown[] } }>('SELECT fitness_ingestion_health() AS health')).rows[0].health.sources).toEqual([])
      expect((await db.query('SELECT id FROM canonical_activities')).rows).toHaveLength(1)
    } finally { await db.exec('ROLLBACK') }
  })
  it('replaces stale Strava-only daily values without erasing measured Garmin wellness',async () => {
    await ingest('strava','2026-12-07',{ date:'2026-12-07',active_calories:0,resting_hr:0,avg_hr:140 },'daily')
    await ingest('garmin','2026-12-07',{ date:'2026-12-07',resting_hr:52,steps:100 },'daily')
    const connection = (await db.query<{ id:string }>("INSERT INTO platform_connections(user_id,platform) VALUES ($1,'strava') RETURNING id",[uid])).rows[0].id
    const claim = (await db.query<{ owner:string }>('SELECT begin_strava_sync($1,false) AS owner',[connection])).rows[0].owner
    const records = [{ kind:'daily',source_id:'2026-12-07',data:{ date:'2026-12-07',avg_hr:145,active_calories:null,resting_hr:null } }]
    await db.query('SELECT complete_strava_sync($1,$2,$3::jsonb,$4::date[])',[connection,claim,JSON.stringify(records),['2026-12-07']])
    expect((await db.query('SELECT resting_hr,steps,active_calories,avg_hr FROM canonical_daily_metrics')).rows).toEqual([{ resting_hr:52,steps:100,active_calories:null,avg_hr:145 }])
  })
  it('records a successful empty Strava fetch as coverage, invalidates the plan and fences concurrent attempts',async () => {
    const connection = (await db.query<{ id:string }>("INSERT INTO platform_connections(user_id,platform) VALUES ($1,'strava') RETURNING id",[uid])).rows[0].id
    const claim = (await db.query<{ owner:string }>('SELECT begin_strava_sync($1,false) AS owner',[connection])).rows[0].owner
    expect((await db.query('SELECT begin_strava_sync($1,true) AS owner',[connection])).rows).toEqual([{ owner:null }])
    await expect(db.query('SELECT complete_strava_sync($1,NULL,$2::jsonb,$3::date[])',[connection,'[]',['2026-12-07']])).rejects.toThrow('lease expired')
    const revision = (await db.query<{ revision:number }>('SELECT revision FROM fitness_data_state WHERE user_id = $1',[uid])).rows[0].revision
    await db.query('SELECT complete_strava_sync($1,$2,$3::jsonb,$4::date[])',[connection,claim,'[]',['2026-12-07']])
    expect((await db.query('SELECT provider,date::text FROM fitness_sync_coverage')).rows).toEqual([{ provider:'strava',date:'2026-12-07' }])
    expect((await db.query<{ revision:number }>('SELECT revision FROM fitness_data_state WHERE user_id = $1',[uid])).rows[0].revision).not.toBe(revision)
    expect((await db.query('SELECT begin_strava_sync($1,false) AS owner',[connection])).rows).toEqual([{ owner:null }])
    const health = (await db.query<{ data:{ sources:Array<{ last_sync_success_at:string; last_activity_at:null }> } }>('SELECT fitness_ingestion_health() AS data')).rows[0].data
    expect(health.sources[0]).toMatchObject({ last_activity_at:null })
    expect(health.sources[0].last_sync_success_at).toBeTruthy()
    await expect(db.query('SELECT fail_strava_sync($1,$2,$3)',[connection,claim,'authorization'])).rejects.toThrow('lease expired')
  })
  it('rolls back a failed Strava snapshot without claiming coverage or successful sync',async () => {
    const connection = (await db.query<{ id:string }>("INSERT INTO platform_connections(user_id,platform) VALUES ($1,'strava') RETURNING id",[uid])).rows[0].id
    const claim = (await db.query<{ owner:string }>('SELECT begin_strava_sync($1,false) AS owner',[connection])).rows[0].owner
    const records = [{ kind:'daily',source_id:'2026-12-06',data:{ date:'2026-12-06',steps:10 } },{ kind:'daily',source_id:'2026-12-07',data:{ date:'2026-12-07',steps:-1 } }]
    await expect(db.query('SELECT complete_strava_sync($1,$2,$3::jsonb,$4::date[])',[connection,claim,JSON.stringify(records),['2026-12-07']])).rejects.toThrow()
    expect((await db.query('SELECT * FROM fitness_source_records')).rows).toEqual([])
    expect((await db.query('SELECT * FROM fitness_sync_coverage')).rows).toEqual([])
    await db.query('SELECT fail_strava_sync($1,$2,$3)',[connection,claim,'invalid_data'])
    expect((await db.query('SELECT last_success_at,last_error_code FROM fitness_provider_syncs')).rows).toEqual([{ last_success_at:null,last_error_code:'invalid_data' }])
    expect((await db.query('SELECT begin_strava_sync($1,false) AS owner',[connection])).rows).toEqual([{ owner:null }])
  })
  it('ignores unavailable stress samples but retains malformed readings or real zero measurements',async () => {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'known')",[uid])
    await db.exec(`INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,payload) VALUES
      ('known','stress','{"timeOffsetStressLevelValues":{"0":-1,"1":-2}}'),
      ('known','stress','{"timeOffsetStressLevelValues":{"0":0}}'),
      ('known','stress','{"timeOffsetStressLevelValues":{"0":"bad"}}')`)
    const raw=await db.query<{ id:string }>("SELECT id FROM garmin_webhook_deliveries WHERE payload->'timeOffsetStressLevelValues'->>'0' = '-1'")
    const outcome=await db.query<{ result:{ ignored:number } }>('SELECT ingest_garmin_batch($1::jsonb) AS result',[JSON.stringify([{ id:raw.rows[0].id,error:'No valid supported measurements' }])])
    expect(outcome.rows[0].result.ignored).toBe(1)
    expect((await db.query("SELECT count(*)::integer AS count FROM garmin_webhook_deliveries WHERE NOT processed")).rows).toEqual([{ count:2 }])
  })
  it('keeps unused epochs and optional metrics out of the actionable queue and never guesses orphan ownership', async () => {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'known')",[uid])
    await db.exec("INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,payload) VALUES ('unknown','heart_rate','{}'),('known','user_metrics','{\"fitnessAge\":30}'),('unknown','daily_summary','{\"steps\":100}')")
    const outcome = await db.query<{ result:{ ignored:number; quarantined:number } }>('SELECT classify_garmin_backlog(100) AS result')
    expect(outcome.rows[0].result).toEqual({ ignored:2,quarantined:1 })
    expect((await db.query("SELECT user_id,processed,quarantine_reason FROM garmin_webhook_deliveries WHERE webhook_type = 'daily_summary'")).rows).toEqual([{ user_id:null,processed:false,quarantine_reason:'unmatched_identity' }])
    expect((await db.query('SELECT id FROM get_pending_garmin_batch(100)')).rows).toEqual([])
    await db.query("UPDATE platform_connections SET garmin_user_id = 'unknown' WHERE user_id = $1",[uid])
    expect((await db.query("SELECT user_id,processing_status,quarantine_reason FROM garmin_webhook_deliveries WHERE webhook_type = 'daily_summary'")).rows).toEqual([{ user_id:uid,processing_status:'pending',quarantine_reason:null }])
    expect((await db.query('SELECT id FROM get_pending_garmin_batch(100)')).rows).toHaveLength(1)
  })
  it('atomically ingests and acknowledges a Garmin batch once using verified ownership, not the supplied legacy owner', async () => {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'known')",[uid])
    const raw = await db.query<{ id:string }>("INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,payload) VALUES ('known','daily_summary','{}') RETURNING id")
    const item = { id:raw.rows[0].id,records:[{ kind:'daily',source_id:'2026-01-01',data:{ date:'2026-01-01',steps:0 } }] }
    for (let i=0;i<2;i++) await db.query('SELECT ingest_garmin_batch($1::jsonb)',[JSON.stringify([item])])
    expect((await db.query('SELECT user_id,processed,processing_status FROM garmin_webhook_deliveries')).rows).toEqual([{ user_id:uid,processed:true,processing_status:'processed' }])
    expect((await db.query('SELECT steps FROM canonical_daily_metrics')).rows).toEqual([{ steps:0 }])
    const health = await db.query<{ result:{ sources:Array<{ pending:number; last_ingested_at:string; last_activity_at:null }> } }>('SELECT fitness_ingestion_health() AS result')
    expect(health.rows[0].result.sources[0]).toMatchObject({ pending:0,last_activity_at:null })
    expect(health.rows[0].result.sources[0].last_ingested_at).toBeTruthy()
  })
  it('rolls back all measurements in a failed raw delivery before retrying and bounds transient failures', async () => {
    await db.query("INSERT INTO platform_connections(user_id,garmin_user_id) VALUES ($1,'known')",[uid])
    const raw = await db.query<{ id:string }>("INSERT INTO garmin_webhook_deliveries(garmin_user_id,webhook_type,payload,attempts) VALUES ('known','daily_summary','{}',7) RETURNING id")
    const item = { id:raw.rows[0].id,records:[{ kind:'daily',source_id:'2026-01-01',data:{ date:'2026-01-01',steps:100 } },{ kind:'daily',source_id:'2026-01-02',data:{ date:'2026-01-02',steps:-1 } }] }
    await db.query('SELECT ingest_garmin_batch($1::jsonb)',[JSON.stringify([item])])
    expect((await db.query('SELECT steps FROM canonical_daily_metrics')).rows).toEqual([])
    expect((await db.query('SELECT processed,processing_status,quarantine_reason FROM garmin_webhook_deliveries')).rows).toEqual([{ processed:false,processing_status:'quarantined',quarantine_reason:'retry_exhausted' }])
  })
  it('rejects missing batch content and keeps recovery and diagnostics service-only', async () => {
    await expect(db.query('SELECT ingest_garmin_batch(NULL)')).rejects.toThrow('Invalid ingestion batch')
    await db.exec('SET ROLE authenticated')
    try {
      await expect(db.query('SELECT classify_garmin_backlog(1)')).rejects.toThrow('permission denied')
      await expect(db.query('SELECT fitness_ingestion_health()')).rejects.toThrow('permission denied')
      await expect(db.query('SELECT * FROM fitness_provider_syncs')).rejects.toThrow('permission denied')
      await expect(db.query('SELECT begin_strava_sync($1,false)',[uid])).rejects.toThrow('permission denied')
    } finally { await db.exec('RESET ROLE') }
  })
  it('can persist Garmin deregistration against the migrated connection constraint', async () => {
    await db.query('INSERT INTO public.platform_connections(user_id) VALUES ($1)', [uid])
    await db.query('UPDATE public.platform_connections SET status = $1 WHERE user_id = $2', ['deregistered',uid])
    expect((await db.query('SELECT status FROM public.platform_connections')).rows).toEqual([{ status:'deregistered' }])
  })
  it('durably queues raw Apple corrections without resetting worker acknowledgements', async () => {
    await db.query('INSERT INTO apple_health_daily_metrics(user_id,date,steps,canonical_processed) VALUES ($1,$2,1000,true)',[uid,'2026-01-01'])
    expect((await db.query('SELECT canonical_processed FROM apple_health_daily_metrics')).rows).toEqual([{ canonical_processed:false }])
    await db.exec('UPDATE apple_health_daily_metrics SET canonical_processed = true')
    expect((await db.query('SELECT canonical_processed FROM apple_health_daily_metrics')).rows).toEqual([{ canonical_processed:true }])
    await db.exec('UPDATE apple_health_daily_metrics SET steps = 2000')
    expect((await db.query('SELECT canonical_processed FROM apple_health_daily_metrics')).rows).toEqual([{ canonical_processed:false }])
  })
  it('replays idempotently and applies same-source corrections', async () => {
    expect((await ingest('garmin','one')).action).toBe('inserted')
    expect((await ingest('garmin','one')).action).toBe('skipped')
    await ingest('garmin','one',{ duration_seconds: 2100, avg_hr: 142 })
    const { rows } = await db.query<{ duration_seconds: number }>('SELECT duration_seconds FROM canonical_activities')
    expect(rows).toEqual([{ duration_seconds: 2100 }])
  })
  it('serializes simultaneous replays of the same identity', async () => {
    await Promise.all(Array.from({ length: 5 }, () => ingest('garmin','one')))
    const { rows } = await db.query('SELECT id FROM canonical_activities')
    expect(rows).toHaveLength(1)
  })
  it.each([['garmin','strava','apple_health'],['apple_health','strava','garmin'],['strava','garmin','apple_health']])('keeps field provenance independent of import order %s,%s,%s', async (...order) => {
    for (const provider of order) await ingest(provider,provider,{ avg_hr: provider === 'garmin' ? 50 : 80, elevation_gain_meters: provider === 'strava' ? 100 : 50 })
    const { rows } = await db.query<{ avg_hr: number; elevation_gain_meters: number; field_provenance: { avg_hr: { provider: string } } }>('SELECT avg_hr,elevation_gain_meters,field_provenance FROM canonical_activities')
    expect(rows).toHaveLength(1)
    expect(rows[0].avg_hr).toBe(50)
    expect(rows[0].elevation_gain_meters).toBe(100)
    expect(rows[0].field_provenance.avg_hr.provider).toBe('garmin')
  })
  it('does not merge separate same-provider workouts or incompatible durations', async () => {
    await ingest('garmin','one')
    await ingest('garmin','two')
    await ingest('apple_health','three',{ duration_seconds: 60 })
    expect((await db.query('SELECT id FROM canonical_activities')).rows).toHaveLength(3)
  })
  it('merges partial daily readings without erasing measured zeros', async () => {
    await ingest('garmin','2026-01-01',{ date:'2026-01-01',steps:5000,stress_level:0 },'daily')
    await ingest('garmin','2026-01-01',{ date:'2026-01-01',steps:null,body_battery_high:95 },'daily')
    await ingest('apple_health','2026-01-01',{ date:'2026-01-01',steps:7000,hrv:42 },'daily')
    expect((await db.query('SELECT steps,stress_level,body_battery_high,hrv FROM canonical_daily_metrics')).rows).toEqual([{ steps:5000,stress_level:0,body_battery_high:95,hrv:42 }])
  })
  it('uses field observation times for out-of-order daily streams', async () => {
    const at = async (data:Record<string,unknown>,time:string) => db.query('SELECT public.upsert_fitness_source($1,$2,$3,$4,$5::jsonb,$6::timestamptz)',[uid,'garmin','daily','2026-01-01',JSON.stringify({ date:'2026-01-01',...data }),time])
    await at({ steps:8000 },'2026-01-02T03:00:00Z')
    await at({ body_battery_high:90 },'2026-01-02T02:00:00Z')
    await at({ steps:5000 },'2026-01-02T01:00:00Z')
    const { rows } = await db.query<{ steps:number;body_battery_high:number;field_provenance:{ steps:{ observed_at:string };body_battery_high:{ observed_at:string } } }>('SELECT steps,body_battery_high,field_provenance FROM canonical_daily_metrics')
    expect(rows[0].steps).toBe(8000)
    expect(rows[0].body_battery_high).toBe(90)
    expect(new Date(rows[0].field_provenance.steps.observed_at).getUTCHours()).toBe(3)
    expect(new Date(rows[0].field_provenance.body_battery_high.observed_at).getUTCHours()).toBe(2)
  })
  it('prefers measured resting HR over an estimate, including within a provider', async () => {
    await ingest('garmin','2026-01-01',{ date:'2026-01-01',resting_hr:90,resting_hr_estimated:true },'daily')
    await ingest('apple_health','2026-01-01',{ date:'2026-01-01',resting_hr:50,resting_hr_estimated:false },'daily')
    expect((await db.query('SELECT resting_hr FROM canonical_daily_metrics')).rows).toEqual([{ resting_hr:50 }])
    await ingest('garmin','2026-01-01',{ date:'2026-01-01',resting_hr:52,resting_hr_estimated:false },'daily')
    await ingest('garmin','2026-01-01',{ date:'2026-01-01',resting_hr:85,resting_hr_estimated:true },'daily')
    expect((await db.query('SELECT resting_hr FROM canonical_daily_metrics')).rows).toEqual([{ resting_hr:52 }])
  })
  it('rolls back invalid measurements and rejects non-service writes', async () => {
    await expect(ingest('garmin','bad',{ duration_seconds:-1 })).rejects.toThrow('Invalid activity')
    expect((await db.query('SELECT id FROM fitness_source_records')).rows).toHaveLength(0)
    await db.exec('SET ROLE authenticated')
    try { await expect(ingest('garmin','blocked')).rejects.toThrow('permission denied') } finally { await db.exec('RESET ROLE') }
  })
  it('restricts source reads to the authenticated user and invalidates caches on changes', async () => {
    await ingest('garmin','one')
    await db.query('INSERT INTO generated_plans(user_id) VALUES ($1)',[uid])
    await ingest('garmin','one',{ avg_hr:123 })
    expect((await db.query('SELECT user_id FROM generated_plans')).rows).toHaveLength(0)
    await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false)")
    try { expect((await db.query('SELECT id FROM fitness_source_records')).rows).toHaveLength(0) } finally { await db.exec('RESET ROLE') }
  })
})
