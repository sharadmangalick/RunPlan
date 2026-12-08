import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeWebhookDeliveries } from '@/lib/platforms/garmin/webhook-data'
import { processStoredAppleRow } from '@/lib/platforms/apple-health/ingestion'
import { ingestPlatformData } from './fetch'

const healthTypes = new Set(['activity','sleep','daily_summary','stress','health_snapshot','user_metrics'])

export async function processPendingFitnessUploads(supabase: SupabaseClient, limit = 100): Promise<{ processed:number; ignored:number; failed:number }> {
  const counts = { processed:0,ignored:0,failed:0 }
  const now = new Date().toISOString()
  const pending = (ascending:boolean,count:number) => supabase.from('garmin_webhook_deliveries').select('*').eq('processed',false)
    .lte('next_attempt_at',now).order('created_at',{ ascending }).order('id',{ ascending }).limit(count)
  const [recent,backlog] = await Promise.all([pending(false,Math.ceil(limit * 0.75)),pending(true,Math.max(1,Math.floor(limit * 0.25)))])
  for (const result of [recent,backlog]) if (result.error) throw new Error(`Failed to load pending Garmin deliveries: ${result.error.message}`)
  const deliveries = Array.from(new Map([...(recent.data || []),...(backlog.data || [])].map(row => [row.id,row])).values())
    .sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  for (const delivery of deliveries) {
    const attempts = delivery.attempts + 1
    try {
      let userId: string | null = delivery.user_id
      let connectionId: string | null = null
      if (delivery.garmin_user_id) {
        const { data:connection,error:lookupError } = await supabase.from('platform_connections').select('id,user_id')
          .eq('platform','garmin').eq('garmin_user_id',delivery.garmin_user_id).maybeSingle()
        if (lookupError) throw new Error(`Garmin attribution failed: ${lookupError.message}`)
        if (connection) { userId = connection.user_id; connectionId = connection.id }
      }
      if (!userId) throw new Error('Unmatched Garmin identity; awaiting connection attribution')
      let ignored = false
      if (healthTypes.has(delivery.webhook_type)) {
        const platformData = normalizeWebhookDeliveries([delivery])
        if (![platformData.activities,platformData.sleep,platformData.dailySummaries,platformData.heartRate,platformData.vo2max || []].some(items => items.length)) {
          throw new Error(`No valid measurements in ${delivery.webhook_type} delivery`)
        }
        await ingestPlatformData({ supabase,userId,provider:'garmin',platformData,observedAt:delivery.created_at })
      } else if (delivery.webhook_type === 'deregistration') {
        if (!connectionId) throw new Error('Deregistration has no matching connection')
        const { error:updateError } = await supabase.from('platform_connections').update({ status:'deregistered',updated_at:now }).eq('id',connectionId)
        if (updateError) throw new Error(updateError.message)
      } else if (delivery.webhook_type === 'heart_rate') {
        // Garmin epochs contain intensity, not resting heart rate. Retain them explicitly as ignored.
        ignored = true
      } else if (delivery.webhook_type !== 'user_permission') {
        throw new Error(`Unsupported webhook type: ${delivery.webhook_type}`)
      }
      const { error:updateError } = await supabase.from('garmin_webhook_deliveries').update({ user_id:userId,processed:true,processed_at:now,
        processing_status:ignored ? 'ignored' : 'processed',error_message:null,attempts }).eq('id',delivery.id)
      if (updateError) throw new Error(`Failed to commit webhook outcome: ${updateError.message}`)
      counts[ignored ? 'ignored' : 'processed']++
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure)
      console.error('Garmin canonical processing failed',{ id:delivery.id,error:message })
      const { error:updateError } = await supabase.from('garmin_webhook_deliveries').update({ attempts,processed:false,processing_status:'failed',error_message:message,
        next_attempt_at:new Date(Date.now() + Math.min(3600,60 * 2 ** Math.min(attempts,6)) * 1000).toISOString() }).eq('id',delivery.id)
      if (updateError) throw new Error(`Failed to persist webhook retry: ${updateError.message}`)
      counts.failed++
    }
  }
  for (const kind of ['workout','daily'] as const) {
    const table = kind === 'workout' ? 'apple_health_workouts' : 'apple_health_daily_metrics'
    const { data:rows,error:readError } = await supabase.from(table).select('*').eq('canonical_processed',false)
      .lte('canonical_next_attempt_at',now).order(kind === 'workout' ? 'start_time' : 'date',{ ascending:false }).limit(limit)
    if (readError) throw new Error(`Failed to load pending Apple uploads: ${readError.message}`)
    for (const row of rows || []) {
      try { await processStoredAppleRow(supabase,kind,row); counts.processed++ }
      catch (failure) { console.error('Apple canonical retry failed',{ id:row.id,error:String(failure) }); counts.failed++ }
    }
  }
  return counts
}
