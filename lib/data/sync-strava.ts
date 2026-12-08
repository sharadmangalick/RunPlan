import type { SupabaseClient } from '@supabase/supabase-js'
import { stravaFailureReason, syncStravaConnection } from '@/lib/platforms/strava/sync'
import { DEFAULT_TIME_ZONE } from '@/lib/dates'
import { readAllPages } from './pagination'

interface Connection { id:string; user_id:string; tokens_encrypted:string; iv:string }

export async function syncReportingStravaConnections(db:SupabaseClient,force = false) {
  const configs = await readAllPages<{ user_id:string }>((start,end) => db.from('training_configs').select('user_id').eq('email_enabled',true)
    .order('user_id').range(start,end).abortSignal(AbortSignal.timeout(10000)),'Strava reporting eligibility')
  const results = { synced:0,skipped:0,failed:0,deferred:0,failure_reasons:{} as Record<string,number> }
  if (!configs?.length) return results
  const userIds = configs.map(config => config.user_id)
  const connections = await readAllPages<Connection>((start,end) => db.from('platform_connections').select('id,user_id,tokens_encrypted,iv')
    .eq('platform','strava').eq('status','active').in('user_id',userIds).order('id').range(start,end).abortSignal(AbortSignal.timeout(10000)),'Strava connections')
  if (!connections.length) return results
  const profiles = await readAllPages<{ id:string; timezone:string | null }>((start,end) => db.from('user_profiles').select('id,timezone')
    .in('id',connections.map(connection => connection.user_id)).order('id').range(start,end).abortSignal(AbortSignal.timeout(10000)),'Strava time zones')
  const timeZones = new Map(profiles.map(profile => [profile.id,profile.timezone || DEFAULT_TIME_ZONE]))
  const deadline = Date.now() + 45000
  for (const [index,connection] of connections.entries()) {
    if (Date.now() > deadline) { results.deferred = connections.length - index;break }
    if (!timeZones.has(connection.user_id)) throw new Error('Missing Strava user profile')
    try { results[await syncStravaConnection(db,connection.user_id,connection,timeZones.get(connection.user_id),force)]++ }
    catch (failure) {
      console.error('Scheduled Strava sync failed',failure)
      results.failed++
      const reason = stravaFailureReason(failure)
      results.failure_reasons[reason] = (results.failure_reasons[reason] || 0) + 1
    }
  }
  return results
}
