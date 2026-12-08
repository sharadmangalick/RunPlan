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
    CREATE TABLE public.platform_connections(user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE, status text DEFAULT 'active' CONSTRAINT platform_connections_status_check CHECK (status IN ('active','expired','error')));
    CREATE TABLE public.garmin_webhook_deliveries(id uuid, processed boolean DEFAULT false);
  `)
  await db.exec(migration('20260723100000_canonical_data_tables.sql'))
  await db.exec(migration('20260521110000_mobile_api_tables.sql'))
  await db.exec(migration('20260521120000_apple_health_daily_metrics.sql'))
  await db.exec('ALTER TABLE public.plan_history ENABLE ROW LEVEL SECURITY; CREATE POLICY "Service role can manage plan history" ON public.plan_history FOR ALL USING (true) WITH CHECK (true)')
  await db.exec(migration('20261208010000_correctness_sources.sql'))
  await db.exec(migration('20261208020000_connection_deregistration_status.sql'))
}, 30000)
beforeEach(async () => {
  await db.exec('DELETE FROM auth.users; DELETE FROM public.fitness_data_state; DELETE FROM public.generated_plans;')
  await db.query('INSERT INTO auth.users VALUES ($1)', [uid])
})
afterAll(async () => { await db?.close() })

describe('transactional canonical sources', () => {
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
