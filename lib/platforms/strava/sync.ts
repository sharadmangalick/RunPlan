import type { SupabaseClient } from '@supabase/supabase-js'
import type { AllPlatformData, StravaTokens } from '../interface'
import { freshConnectionTokens } from '../refresh'
import { StravaAdapter } from './adapter'
import { completeCoverageDates } from '@/lib/data/coverage'
import { DEFAULT_TIME_ZONE } from '@/lib/dates'

export async function getStravaSyncData(supabase: SupabaseClient, userId: string, connection: { id: string; tokens_encrypted: string; iv: string }, timeZone = DEFAULT_TIME_ZONE): Promise<AllPlatformData> {
  const adapter = new StravaAdapter()
  const tokens = await freshConnectionTokens<StravaTokens>(supabase,userId,connection.id,'strava',value => adapter.isTokenValid(value),async current => {
    const refreshed = await adapter.refreshTokens(current)
    if (!refreshed.success || !refreshed.tokens || !('athlete_id' in refreshed.tokens)) throw new Error(refreshed.error || 'Strava token refresh failed')
    return { ...refreshed.tokens,athlete_id:refreshed.tokens.athlete_id || current.athlete_id }
  })
  const data = await adapter.getAllData(tokens, 35)
  return { ...data,coverage:{ completeDates:completeCoverageDates(new Date(Date.now() - 35 * 86400000),new Date(),timeZone),timeZone } }
}
