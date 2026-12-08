import type { SupabaseClient } from '@supabase/supabase-js'
import type { AllPlatformData, StravaTokens } from '../interface'
import { decryptTokens, encryptTokens } from '@/lib/encryption'
import { StravaAdapter } from './adapter'
import { completeCoverageDates } from '@/lib/data/coverage'
import { DEFAULT_TIME_ZONE } from '@/lib/dates'

export async function getStravaSyncData(supabase: SupabaseClient, userId: string, connection: { id: string; tokens_encrypted: string; iv: string }, timeZone = DEFAULT_TIME_ZONE): Promise<AllPlatformData> {
  let tokens = decryptTokens<StravaTokens>(connection.tokens_encrypted, connection.iv)
  const adapter = new StravaAdapter()
  if (!adapter.isTokenValid(tokens)) {
    const refreshed = await adapter.refreshTokens(tokens)
    if (!refreshed.success || !refreshed.tokens) throw new Error(refreshed.error || 'Strava token refresh failed')
    const rotated = refreshed.tokens as StravaTokens
    tokens = { ...rotated, athlete_id: rotated.athlete_id || tokens.athlete_id }
    const { error } = await supabase.from('platform_connections').update({
      ...encryptTokens(tokens), expires_at: new Date(tokens.expires_at * 1000).toISOString(), updated_at: new Date().toISOString(),
    }).eq('id', connection.id).eq('user_id', userId)
    if (error) throw new Error(`Failed to persist refreshed Strava credentials: ${error.message}`)
  }
  const data = await adapter.getAllData(tokens, 35)
  return { ...data,coverage:{ completeDates:completeCoverageDates(new Date(Date.now() - 35 * 86400000),new Date(),timeZone),timeZone } }
}
