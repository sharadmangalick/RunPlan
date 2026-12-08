import type { SupabaseClient } from '@supabase/supabase-js'
import type { AllPlatformData } from '../interface'
import { freshGarminTokens } from './tokens'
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
    const adapter = new GarminAdapter()
    const tokens = await freshGarminTokens(supabase,userId,connection.id)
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
