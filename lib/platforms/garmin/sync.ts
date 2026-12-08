import type { SupabaseClient } from '@supabase/supabase-js'
import type { AllPlatformData, GarminOAuthTokens } from '../interface'
import { decryptTokens, encryptTokens } from '@/lib/encryption'
import { log } from '@/lib/logging'
import { GarminAdapter } from './adapter'
import { getWebhookHealthData, mergeWithWebhookData } from './webhook-data'
import { completeCoverageDates } from '@/lib/data/coverage'
import { DEFAULT_TIME_ZONE } from '@/lib/dates'

export async function getGarminSyncData(
  supabase: SupabaseClient,
  userId: string,
  connection: { id: string; tokens_encrypted: string; iv: string },
  timeZone = DEFAULT_TIME_ZONE,
): Promise<AllPlatformData> {
  // Pushed data remains usable even if the pull API or OAuth refresh is unavailable.
  const webhookData = await getWebhookHealthData(supabase, userId, 30)
  let pullData: AllPlatformData = { activities: [], sleep: [], heartRate: [], dailySummaries: [] }
  let completeDates: string[] = []

  try {
    let tokens = decryptTokens<GarminOAuthTokens>(connection.tokens_encrypted, connection.iv)
    const adapter = new GarminAdapter()
    if (!adapter.isTokenValid(tokens)) {
      const refreshed = await adapter.refreshTokens(tokens)
      if (!refreshed.success || !refreshed.tokens) {
        throw new Error(refreshed.error || 'Failed to refresh Garmin tokens')
      }
      tokens = { ...refreshed.tokens as GarminOAuthTokens, user_id: (refreshed.tokens as GarminOAuthTokens).user_id || tokens.user_id }
      const { error } = await supabase.from('platform_connections').update({
        ...encryptTokens(tokens),
        expires_at: new Date(tokens.expires_at * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', connection.id)
      if (error) throw new Error(`Failed to persist refreshed Garmin tokens: ${error.message}`)
    }
    pullData = await adapter.getAllData(tokens, 7)
    completeDates = completeCoverageDates(new Date(Date.now() - 7 * 86400000),new Date(),timeZone)
  } catch (error) {
    log('error', 'Garmin pull sync failed; checking pushed data freshness', { userId, error: String(error) })
    const cutoff = Date.now() - 48 * 60 * 60 * 1000
    const hasRecentPush = webhookData.activities.some(a => a.date.getTime() >= cutoff)
      || [...webhookData.dailySummaries, ...webhookData.sleep, ...webhookData.heartRate]
        .some(day => new Date(day.date).getTime() >= cutoff)
    if (!hasRecentPush) throw error
  }

  return { ...mergeWithWebhookData(pullData, webhookData),coverage:{ completeDates,timeZone } }
}
