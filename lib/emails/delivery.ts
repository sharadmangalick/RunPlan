import type { SupabaseClient } from '@supabase/supabase-js'
import { acquireLease, releaseLease } from '@/lib/data/leases'
import { localDate } from '@/lib/dates'

interface EmailPayload { from:string; to:string; subject:string; html:string }
interface Delivery { id:string; delivery_key:string; platform:string; payload:EmailPayload | null; first_attempt_at:string; status:'pending' | 'sent' }
interface PreparedEmail { userId:string; timeZone:string; platform:string; note?:string; payload:EmailPayload }

export async function deliverWeeklyEmail(db:SupabaseClient, input:PreparedEmail): Promise<'sent' | 'skipped'> {
  const outcome = await processWeeklyDelivery(db,input)
  if (!outcome) throw new Error('Email content was not prepared')
  return outcome
}

export function resumeWeeklyEmail(db:SupabaseClient, userId:string): Promise<'sent' | 'skipped' | null> {
  return processWeeklyDelivery(db,{ userId })
}

async function processWeeklyDelivery(db:SupabaseClient, input:PreparedEmail | { userId:string }): Promise<'sent' | 'skipped' | null> {
  const key = `email:${input.userId}`
  const owner = await acquireLease(db,key)
  if (!owner) return 'skipped'
  let deliveryId:string | undefined
  try {
    const { data:pending,error:pendingError } = await db.from('email_deliveries').select('id,delivery_key,platform,payload,first_attempt_at,status')
      .eq('user_id',input.userId).eq('status','pending').maybeSingle()
    if (pendingError) throw new Error(`Failed to load pending email: ${pendingError.message}`)
    let delivery: Delivery
    if (pending) {
      delivery = pending as Delivery
    } else {
      if (!('payload' in input)) return null
      if (input.platform === 'strava') throw new Error('Strava delivery is retired')
      const { data:recent,error:recentError } = await db.from('email_history').select('id').eq('user_id',input.userId).eq('status','sent')
        .gte('sent_at',new Date(Date.now() - 23 * 3600000).toISOString()).limit(1)
      if (recentError) throw new Error(`Failed to check email history: ${recentError.message}`)
      if (recent?.length) return 'skipped'
      const deliveryKey = `weekly:${input.userId}:${localDate(new Date(),input.timeZone)}`
      const { data:existing,error:existingError } = await db.from('email_deliveries').select('status').eq('delivery_key',deliveryKey).maybeSingle()
      if (existingError) throw new Error(`Failed to check email delivery: ${existingError.message}`)
      if (existing?.status === 'sent') return 'skipped'
      const { data:created,error:createError } = await db.from('email_deliveries').insert({ user_id:input.userId,delivery_key:deliveryKey,
        platform:input.platform,history_note:input.note || null,payload:input.payload }).select('id,delivery_key,platform,payload,first_attempt_at,status').single()
      if (createError) throw new Error(`Failed to prepare email delivery: ${createError.message}`)
      delivery = created as Delivery
    }
    deliveryId = delivery.id
    if (delivery.platform === 'strava') throw new Error('Retired Strava delivery requires operator reconciliation')
    // Resend retains idempotency keys for 24 hours; never blind-retry an ambiguous older send.
    if (Date.now() - new Date(delivery.first_attempt_at).getTime() >= 23 * 3600000) throw new Error('Pending email exceeds the safe idempotency window; operator review required')
    if (!delivery.payload) throw new Error('Pending email has no frozen payload')
    if (!process.env.RESEND_API_KEY) throw new Error('Email provider is not configured')
    const response = await fetch('https://api.resend.com/emails', { method:'POST',cache:'no-store',signal:AbortSignal.timeout(20000),
      headers:{ authorization:`Bearer ${process.env.RESEND_API_KEY}`,'content-type':'application/json','idempotency-key':delivery.delivery_key },
      body:JSON.stringify(delivery.payload) })
    if (!response.ok) throw new Error(`Email provider rejected delivery (${response.status})`)
    const receipt: unknown = await response.json()
    if (!receipt || typeof receipt !== 'object' || !('id' in receipt) || typeof receipt.id !== 'string' || !receipt.id) throw new Error('Email provider returned no delivery receipt')
    const { error:completeError } = await db.rpc('complete_fitness_email',{ p_delivery_id:delivery.id,p_owner:owner,p_provider_id:receipt.id })
    if (completeError) throw new Error(`Email accepted but receipt persistence failed; retry will reuse the same delivery key: ${completeError.message}`)
    return 'sent'
  } catch (error) {
    if (deliveryId) {
      const { error:recordError } = await db.from('email_deliveries').update({ last_error:error instanceof Error ? error.message : String(error) })
        .eq('id',deliveryId).eq('status','pending')
      if (recordError) console.error('Failed to record pending email error',{ deliveryId,error:recordError.message })
    }
    throw error
  } finally {
    await releaseLease(db,key,owner)
  }
}
