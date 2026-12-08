import type { SupabaseClient } from '@supabase/supabase-js'
import type { AllPlatformData, StravaTokens } from '../interface'
import { freshConnectionTokens } from '../refresh'
import { StravaAdapter } from './adapter'
import { completeCoverageDates } from '@/lib/data/coverage'
import { DEFAULT_TIME_ZONE } from '@/lib/dates'
import { activityToCandidate, dailyDataToCandidates } from '@/lib/data/normalizers'
import { serializeFitnessCandidate } from '@/lib/data/ingestion'
import { ProviderHttpError } from '../http'

export type StravaSyncErrorCode = 'authorization' | 'rate_limited' | 'provider_unavailable' | 'invalid_data' | 'sync_failed'

export function stravaFailureReason(error:unknown):string {
  return error instanceof ProviderHttpError ? `http_${error.status}${error.authorizationReason ? `:${error.authorizationReason}` : ''}` : errorCode(error)
}

function errorCode(error: unknown): StravaSyncErrorCode {
  if (error instanceof ProviderHttpError) {
    if ([401,403].includes(error.status)) return 'authorization'
    if (error.status === 429) return 'rate_limited'
    if (error.status >= 500) return 'provider_unavailable'
  }
  if (error instanceof Error) {
    if (/invalid_grant|token refresh failed.*\b(400|401)\b/i.test(error.message)) return 'authorization'
    if (/timeout|abort/i.test(error.name)) return 'provider_unavailable'
    if (/Invalid Strava activity|Non-finite measurement|Negative measurement/.test(error.message)) return 'invalid_data'
  }
  return 'sync_failed'
}

export async function getStravaSyncData(supabase: SupabaseClient, userId: string, connection: { id: string; tokens_encrypted: string; iv: string }, timeZone = DEFAULT_TIME_ZONE): Promise<AllPlatformData> {
  const adapter = new StravaAdapter(timeZone)
  const tokens = await freshConnectionTokens<StravaTokens>(supabase,userId,connection.id,'strava',value => adapter.isTokenValid(value),async current => {
    const refreshed = await adapter.refreshTokens(current)
    if (!refreshed.success || !refreshed.tokens || !('athlete_id' in refreshed.tokens)) throw new Error(refreshed.error || 'Strava token refresh failed')
    return { ...refreshed.tokens,athlete_id:refreshed.tokens.athlete_id || current.athlete_id }
  })
  const snapshotAt = new Date()
  const data = await new StravaAdapter(timeZone,AbortSignal.timeout(45000)).getAllData(tokens,43,snapshotAt)
  return { ...data,coverage:{ completeDates:completeCoverageDates(new Date(snapshotAt.getTime() - 43 * 86400000),snapshotAt,timeZone),timeZone } }
}

export async function syncStravaConnection(db:SupabaseClient,userId:string,connection:{ id:string; tokens_encrypted:string; iv:string },timeZone = DEFAULT_TIME_ZONE,force = true):Promise<'synced' | 'skipped'> {
  const { data:attemptId,error:beginError } = await db.rpc('begin_strava_sync',{ p_connection_id:connection.id,p_force:force }).abortSignal(AbortSignal.timeout(10000))
  if (beginError) throw new Error(`Failed to begin Strava sync: ${beginError.message}`)
  if (attemptId === null) {
    if (force) throw new Error('Another Strava sync is in progress; retry shortly')
    return 'skipped'
  }
  if (typeof attemptId !== 'string' || !attemptId) throw new Error('Invalid Strava sync claim')
  try {
    const data = await getStravaSyncData(db,userId,connection,timeZone)
    const firstCompleteDate = data.coverage?.completeDates[0]
    if (!firstCompleteDate) throw new Error('Missing complete Strava snapshot coverage')
    const records = [
      ...data.activities.map(activity => ({ kind:'activity',...serializeFitnessCandidate(activityToCandidate(activity,'strava')) })),
      ...dailyDataToCandidates('strava',data.sleep,data.heartRate,data.dailySummaries,data.vo2max)
        .filter(day => day.date >= firstCompleteDate)
        .map(day => ({ kind:'daily',...serializeFitnessCandidate(day) })),
    ]
    const { error } = await db.rpc('complete_strava_sync',{ p_connection_id:connection.id,p_attempt_id:attemptId,p_records:records,p_complete_dates:data.coverage?.completeDates || [] }).abortSignal(AbortSignal.timeout(60000))
    if (error) throw new Error(`Failed to commit Strava snapshot: ${error.message}`)
    return 'synced'
  } catch (failure) {
    const retrySeconds = failure instanceof ProviderHttpError && failure.retryAfterMilliseconds != null
      ? Math.min(86400,Math.max(3600,Math.ceil(failure.retryAfterMilliseconds / 1000))) : 3600
    const { error } = await db.rpc('fail_strava_sync',{ p_connection_id:connection.id,p_attempt_id:attemptId,p_error_code:errorCode(failure),p_retry_after_seconds:retrySeconds }).abortSignal(AbortSignal.timeout(10000))
    if (error) throw new AggregateError([failure,new Error(error.message)],'Strava sync failed and its failure could not be recorded')
    throw failure
  }
}
