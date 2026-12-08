import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeWebhookDeliveries } from '@/lib/platforms/garmin/webhook-data'
import { processStoredAppleRow } from '@/lib/platforms/apple-health/ingestion'
import { activityToCandidate, dailyDataToCandidates } from './normalizers'
import { serializeFitnessCandidate } from './ingestion'

export interface UploadOutcomes { processed:number; ignored:number; failed:number; quarantined:number }

export async function processPendingFitnessUploads(supabase: SupabaseClient, limit = 100): Promise<UploadOutcomes> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error('Invalid upload processing batch size')
  const counts:UploadOutcomes = { processed:0,ignored:0,failed:0,quarantined:0 }
  const { data:classified,error:classifyError } = await supabase.rpc('classify_garmin_backlog',{ p_limit:1000 }).abortSignal(AbortSignal.timeout(30000))
  if (classifyError) throw new Error(`Failed to classify Garmin queue: ${classifyError.message}`)
  if (!classified || typeof classified.ignored !== 'number' || typeof classified.quarantined !== 'number') throw new Error('Invalid Garmin classification outcome')
  counts.ignored += classified.ignored
  counts.quarantined += classified.quarantined
  const { data:deliveries,error:queueError } = await supabase.rpc('get_pending_garmin_batch',{ p_limit:limit }).abortSignal(AbortSignal.timeout(20000))
  if (queueError) throw new Error(`Failed to load pending Garmin deliveries: ${queueError.message}`)
  if (!Array.isArray(deliveries)) throw new Error('Invalid Garmin queue response')
  if (deliveries.length) {
    const items = deliveries.map((delivery:Parameters<typeof normalizeWebhookDeliveries>[0][number] & { id:string }) => {
      try {
        if (['deregistration','user_permission'].includes(delivery.webhook_type)) return { id:delivery.id,records:[] }
        const data = normalizeWebhookDeliveries([delivery])
        const records = [
          ...data.activities.map(value => ({ kind:'activity',...serializeFitnessCandidate(activityToCandidate(value,'garmin')) })),
          ...dailyDataToCandidates('garmin',data.sleep,data.heartRate,data.dailySummaries,data.vo2max)
            .map(value => ({ kind:'daily',...serializeFitnessCandidate(value) })),
        ]
        if (!records.length) throw new Error(`No valid supported measurements in ${delivery.webhook_type}`)
        return { id:delivery.id,records }
      } catch (error) {
        return { id:delivery.id,error:error instanceof Error ? error.message : String(error) }
      }
    })
    if (items.length) {
      const { data:outcome,error } = await supabase.rpc('ingest_garmin_batch',{ p_items:items }).abortSignal(AbortSignal.timeout(60000))
      if (error) throw new Error(`Failed to commit Garmin ingestion batch: ${error.message}`)
      for (const key of ['processed','failed','quarantined','ignored'] as const) {
        if (!outcome || typeof outcome[key] !== 'number') throw new Error('Invalid Garmin batch outcome')
        counts[key] += outcome[key]
      }
    }
  }
  const now = new Date().toISOString()
  for (const kind of ['workout','daily'] as const) {
    const table = kind === 'workout' ? 'apple_health_workouts' : 'apple_health_daily_metrics'
    const { data:rows,error:readError } = await supabase.from(table).select('*').eq('canonical_processed',false)
      .lt('canonical_attempts',8).lte('canonical_next_attempt_at',now).order(kind === 'workout' ? 'start_time' : 'date',{ ascending:false }).limit(limit).abortSignal(AbortSignal.timeout(15000))
    if (readError) throw new Error(`Failed to load pending Apple uploads: ${readError.message}`)
    for (const row of rows || []) {
      try { await processStoredAppleRow(supabase,kind,row); counts.processed++ }
      catch (failure) { console.error('Apple canonical retry failed',{ id:row.id,error:String(failure) }); counts.failed++ }
    }
  }
  return counts
}
