import type { SupabaseClient } from '@supabase/supabase-js'

export interface SourceHealth {
  user_id:string; provider:string; connected_at:string; last_delivery_at:string | null; last_ingested_at:string | null; monitoring_enabled?:boolean
  last_activity_at:string | null; latest_daily_date:string | null; pending:number; overdue:number; quarantined:number
}
interface HealthData { sources:SourceHealth[]; apple:{ overdue:number; quarantined:number }; unmatched_quarantined:number }

export function summarizeSourceHealth(data:HealthData,now = new Date()) {
  const monitored = data.sources.filter(source => source.monitoring_enabled && source.provider === 'garmin')
  const stale = monitored.filter(source => {
    const observed = source.last_delivery_at
    return now.getTime() - new Date(observed || source.connected_at).getTime() > 48 * 3600000
  }).length
  const overdue = data.apple.overdue + data.sources.reduce((sum,source) => sum + source.overdue,0)
  const quarantined = data.apple.quarantined + data.sources.reduce((sum,source) => sum + source.quarantined,0)
  return { healthy:stale === 0 && overdue === 0 && quarantined === 0,stale_sources:stale,failed_syncs:0,overdue_ingestion:overdue,
    quarantined_active:quarantined,unmatched_quarantined:data.unmatched_quarantined,sources_checked:data.sources.length }
}

export async function getSourceHealth(db:SupabaseClient) {
  const [{ data,error },sync] = await Promise.all([
    db.rpc('fitness_ingestion_health').abortSignal(AbortSignal.timeout(30000)),
    db.rpc('fitness_dataset_sync_health').abortSignal(AbortSignal.timeout(15000)),
  ])
  if (error) throw new Error(`Failed to check source health: ${error.message}`)
  if (sync.error) throw new Error(`Failed to check dataset sync health: ${sync.error.message}`)
  if (!sync.data || !Number.isSafeInteger(sync.data.failed_syncs) || sync.data.failed_syncs < 0 || !Number.isSafeInteger(sync.data.paused_datasets) || sync.data.paused_datasets < 0)
    throw new Error('Invalid dataset sync health response')
  if (!data || !Array.isArray(data.sources) || !data.apple || typeof data.apple.overdue !== 'number'
    || typeof data.apple.quarantined !== 'number' || typeof data.unmatched_quarantined !== 'number'
    || data.sources.some((source:SourceHealth) => !['pending','overdue','quarantined'].every(key => typeof source[key as keyof SourceHealth] === 'number')
      || !Number.isFinite(new Date(source.last_delivery_at || source.connected_at).getTime()))) throw new Error('Invalid source health response')
  const health = data as HealthData
  if (health.sources.length) {
    const { data:configs,error:configError } = await db.from('training_configs').select('user_id,email_enabled')
      .in('user_id',Array.from(new Set(health.sources.map(source => source.user_id)))).abortSignal(AbortSignal.timeout(15000))
    if (configError) throw new Error(`Failed to verify source monitoring eligibility: ${configError.message}`)
    const enabled = new Set((configs || []).filter(config => config.email_enabled).map(config => config.user_id))
    health.sources = health.sources.map(source => ({ ...source,monitoring_enabled:enabled.has(source.user_id) }))
  }
  const summary = summarizeSourceHealth(health)
  return { ...health,summary:{ ...summary,healthy:summary.healthy && sync.data.failed_syncs === 0,failed_syncs:sync.data.failed_syncs,paused_datasets:sync.data.paused_datasets } }
}
