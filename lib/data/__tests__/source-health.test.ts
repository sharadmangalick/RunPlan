import { describe,expect,it } from 'vitest'
import { summarizeSourceHealth,getSourceHealth,type SourceHealth } from '../source-health'
import { createClient } from '@supabase/supabase-js'

const now = new Date('2026-12-08T02:00:00Z')
const source:SourceHealth = { user_id:'runner',provider:'garmin',monitoring_enabled:true,connected_at:'2026-12-01T00:00:00Z',last_delivery_at:'2026-12-08T01:00:00Z',last_ingested_at:'2026-12-08T01:01:00Z',last_activity_at:'2026-11-01T00:00:00Z',latest_daily_date:'2026-12-07',pending:0,overdue:0,quarantined:0 }
describe('source health',() => {
  it('alerts on dataset pull/repair failures even when delivery and ingestion queues are healthy',async () => {
    const fetch = async (input:RequestInfo | URL) => new Response(JSON.stringify(String(input).endsWith('fitness_dataset_sync_health')
      ? { failed_syncs:1,paused_datasets:1 } : { sources:[],apple:{ overdue:0,quarantined:0 },unmatched_quarantined:0 }))
    expect((await getSourceHealth(createClient('https://example.supabase.co','test',{ global:{ fetch } }))).summary).toMatchObject({ healthy:false,failed_syncs:1,paused_datasets:1 })
  })
  it('does not monitor retired Strava feeds, including historical successful snapshots',() => {
    const strava = { ...source,provider:'strava',last_delivery_at:null,last_ingested_at:null,last_sync_success_at:'2026-12-08T01:00:00Z',last_activity_at:null }
    expect(summarizeSourceHealth({ sources:[strava],apple:{ overdue:0,quarantined:0 },unmatched_quarantined:0 },now)).toMatchObject({ healthy:true,stale_sources:0,failed_syncs:0 })
    const neverSynced = { ...strava,last_sync_success_at:null }
    expect(summarizeSourceHealth({ sources:[neverSynced],apple:{ overdue:0,quarantined:0 },unmatched_quarantined:0 },now)).toMatchObject({ healthy:true,stale_sources:0 })
  })
  it('ignores historical failures from the retired provider',() => {
    const failedStrava = { ...source,provider:'strava',last_sync_success_at:'2026-12-08T01:00:00Z',last_sync_error_code:'authorization' }
    expect(summarizeSourceHealth({ sources:[failedStrava],apple:{ overdue:0,quarantined:0 },unmatched_quarantined:0 },now)).toMatchObject({ healthy:true,failed_syncs:0,stale_sources:0 })
  })
  it('does not page for incomplete onboarding or explicitly disabled weekly reporting',() => {
    expect(summarizeSourceHealth({ sources:[{ ...source,monitoring_enabled:false,last_delivery_at:null }],apple:{ overdue:0,quarantined:0 },unmatched_quarantined:0 },now).healthy).toBe(true)
  })
  it('does not confuse inactivity or retained orphan samples with a broken feed',() => {
    expect(summarizeSourceHealth({ sources:[source],apple:{ overdue:0,quarantined:0 },unmatched_quarantined:20 },now)).toMatchObject({ healthy:true,stale_sources:0,unmatched_quarantined:20 })
  })
  it('detects missing delivery, stuck ingestion and quarantine independently',() => {
    expect(summarizeSourceHealth({ sources:[{ ...source,last_delivery_at:null,overdue:1,quarantined:1 }],apple:{ overdue:1,quarantined:1 },unmatched_quarantined:0 },now)).toMatchObject({ healthy:false,stale_sources:1,overdue_ingestion:2,quarantined_active:2 })
  })
})
