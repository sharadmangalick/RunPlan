import type { SupabaseClient } from '@supabase/supabase-js'

export interface SourceHealth {
  user_id:string; provider:string; connected_at:string; last_delivery_at:string | null; last_ingested_at:string | null; monitoring_enabled?:boolean
  last_activity_at:string | null; latest_daily_date:string | null; pending:number; overdue:number; quarantined:number
  last_sync_attempt_at?:string | null; last_sync_success_at?:string | null; last_sync_error_code?:string | null
}
interface HealthData { sources:SourceHealth[]; apple:{ overdue:number; quarantined:number }; unmatched_quarantined:number }

export function summarizeSourceHealth(data:HealthData,now = new Date()) {
  const monitored = data.sources.filter(source => source.monitoring_enabled)
  const stale = monitored.filter(source => {
    if (!['garmin','strava'].includes(source.provider)) return false
    const observed = source.provider === 'strava' ? source.last_sync_success_at : source.last_delivery_at
    return now.getTime() - new Date(observed || source.connected_at).getTime() > 48 * 3600000
  }).length
  const failedSyncs = monitored.filter(source => source.provider === 'strava' && source.last_sync_error_code).length
  const overdue = data.apple.overdue + data.sources.reduce((sum,source) => sum + source.overdue,0)
  const quarantined = data.apple.quarantined + data.sources.reduce((sum,source) => sum + source.quarantined,0)
  return { healthy:stale === 0 && overdue === 0 && quarantined === 0 && failedSyncs === 0,stale_sources:stale,failed_syncs:failedSyncs,overdue_ingestion:overdue,
    quarantined_active:quarantined,unmatched_quarantined:data.unmatched_quarantined,sources_checked:data.sources.length }
}

export async function getSourceHealth(db:SupabaseClient) {
  const { data,error } = await db.rpc('fitness_ingestion_health').abortSignal(AbortSignal.timeout(30000))
  if (error) throw new Error(`Failed to check source health: ${error.message}`)
  if (!data || !Array.isArray(data.sources) || !data.apple || typeof data.apple.overdue !== 'number'
    || typeof data.apple.quarantined !== 'number' || typeof data.unmatched_quarantined !== 'number'
    || data.sources.some((source:SourceHealth) => !['pending','overdue','quarantined'].every(key => typeof source[key as keyof SourceHealth] === 'number')
      || !Number.isFinite(new Date(source.last_delivery_at || source.connected_at).getTime())
      || (source.last_sync_success_at != null && !Number.isFinite(Date.parse(source.last_sync_success_at))))) throw new Error('Invalid source health response')
  const health = data as HealthData
  if (health.sources.length) {
    const { data:configs,error:configError } = await db.from('training_configs').select('user_id,email_enabled')
      .in('user_id',Array.from(new Set(health.sources.map(source => source.user_id)))).abortSignal(AbortSignal.timeout(15000))
    if (configError) throw new Error(`Failed to verify source monitoring eligibility: ${configError.message}`)
    const enabled = new Set((configs || []).filter(config => config.email_enabled).map(config => config.user_id))
    health.sources = health.sources.map(source => ({ ...source,monitoring_enabled:enabled.has(source.user_id) }))
  }
  return { ...health,summary:summarizeSourceHealth(health) }
}
