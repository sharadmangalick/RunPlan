import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { acquireLease,releaseLease } from '@/lib/data/leases'
import { localDate } from '@/lib/dates'
import { sendEmail,type EmailPayload } from './provider'

const emailTypes = ['weekly','first_week','welcome','signup_notification','nudge_connect_platform','nudge_set_goals','garmin_migration','scheduler_alert'] as const
export type EmailType = typeof emailTypes[number]
export interface DeliveryResult { status:'sent' | 'skipped' | 'busy' | 'suppressed'; messageId:string | null }
interface Delivery {
  id:string; delivery_key:string; platform:string; payload:unknown; first_attempt_at:string
}
interface PreparedEmail { userId:string; timeZone:string; platform:string; note?:string; payload:EmailPayload }
interface PreparedMessage extends Omit<PreparedEmail,'timeZone'> { type:EmailType; timeZone?:string; incidentId?:string }
export const PLAN_EMAIL_HISTORY_FILTER = 'message_type.is.null,message_type.in.(weekly,first_week)'
const columns = 'id,delivery_key,platform,payload,first_attempt_at,status,message_type,provider_id'
const isPlan = (type:EmailType) => type === 'weekly' || type === 'first_week'
export function isEmailType(value:string):value is EmailType { return emailTypes.some(type => type === value) }
export function emailLeaseKey(userId:string,type:EmailType) { return isPlan(type) ? `email:${userId}` : `email:${type}:${userId}` }
export function isEmailPayload(value:unknown):value is EmailPayload {
  return !!value && typeof value === 'object' && 'from' in value && typeof value.from === 'string'
    && 'to' in value && typeof value.to === 'string' && 'subject' in value && typeof value.subject === 'string'
    && ('html' in value && typeof value.html === 'string' || 'text' in value && typeof value.text === 'string')
}

export async function deliverWeeklyEmail(db:SupabaseClient<Database>,input:PreparedEmail):Promise<'sent' | 'skipped'> {
  const result = await deliverEmail(db,{ ...input,type:'weekly' })
  return result.status === 'sent' ? 'sent' : 'skipped'
}

export async function resumeWeeklyEmail(db:SupabaseClient<Database>,userId:string):Promise<'sent' | 'skipped' | null> {
  const result = await resumeEmail(db,userId,'weekly')
  return result ? result.status === 'sent' ? 'sent' : 'skipped' : null
}

export async function deliverEmail(db:SupabaseClient<Database>,input:PreparedMessage):Promise<DeliveryResult> {
  const result = await processDelivery(db,input)
  if (!result) throw new Error('Email content was not prepared')
  return result
}

export function resumeEmail(db:SupabaseClient<Database>,userId:string,type:EmailType,expectedDeliveryId?:string):Promise<DeliveryResult | null> {
  return processDelivery(db,{ userId,type,expectedDeliveryId })
}

export async function recoverPendingEmails(db:SupabaseClient<Database>,userId?:string) {
  const results = { sent:0,skipped:0,failed:0,deferred:0,errors:[] as string[] }
  const cutoff = new Date(Date.now() - 23 * 3600000).toISOString()
  let expiredQuery = db.from('email_deliveries').select('id',{ head:true,count:'exact' }).eq('status','pending').lt('first_attempt_at',cutoff)
  let pendingQuery = db.from('email_deliveries').select('user_id,message_type',{ count:'exact' }).eq('status','pending').gte('first_attempt_at',cutoff)
    .order('first_attempt_at').limit(10)
  if (userId) { expiredQuery = expiredQuery.eq('user_id',userId);pendingQuery = pendingQuery.eq('user_id',userId) }
  const [expired,pending] = await Promise.all([expiredQuery,pendingQuery])
  if (expired.error || pending.error) throw new Error(`Failed to load email recovery queue: ${(expired.error || pending.error)?.message}`)
  if (expired.count) { results.failed += expired.count;results.errors.push(`${expired.count} pending email deliveries require operator review outside the safe retry window`) }
  const queue = (pending.data || []).map(delivery => {
    if (!isEmailType(delivery.message_type)) throw new Error('Pending email has an unsupported message type; operator review required')
    return { user_id:delivery.user_id,message_type:delivery.message_type }
  })
  const planIds = [...new Set(queue.filter(delivery => isPlan(delivery.message_type)).map(delivery => delivery.user_id))]
  const optedIn = new Set<string>()
  if (planIds.length) {
    const { data:configs,error } = await db.from('training_configs').select('user_id').in('user_id',planIds).eq('email_enabled',true)
    if (error) throw new Error(`Failed to verify email recovery preferences: ${error.message}`)
    for (const config of configs || []) optedIn.add(config.user_id)
  }
  const deadline = Date.now() + 90000
  let attempted = 0
  for (const delivery of queue) {
    if (Date.now() >= deadline) break
    attempted++
    if (isPlan(delivery.message_type)) {
      if (!optedIn.has(delivery.user_id)) { results.skipped++;continue }
    }
    try {
      const result = await resumeEmail(db,delivery.user_id,delivery.message_type)
      if (result?.status === 'sent') results.sent++
      else results.skipped++
    } catch (error) {
      results.failed++
      results.errors.push(error instanceof Error ? error.message : 'Email recovery failed')
    }
  }
  results.deferred = Math.max(0,(pending.count ?? pending.data?.length ?? 0) - attempted)
  return results
}

async function processDelivery(db:SupabaseClient<Database>,input:PreparedMessage | { userId:string; type:EmailType; expectedDeliveryId?:string }):Promise<DeliveryResult | null> {
  const key = emailLeaseKey(input.userId,input.type)
  const owner = await acquireLease(db,key)
  if (!owner) return { status:'busy',messageId:null }
  let deliveryId:string | undefined
  try {
    let pendingQuery = db.from('email_deliveries').select(columns).eq('user_id',input.userId).eq('status','pending')
    pendingQuery = isPlan(input.type) ? pendingQuery.in('message_type',['weekly','first_week']) : pendingQuery.eq('message_type',input.type)
    const { data:pending,error:pendingError } = await pendingQuery.maybeSingle()
    if (pendingError) throw new Error(`Failed to load pending email: ${pendingError.message}`)
    if ('expectedDeliveryId' in input && input.expectedDeliveryId && pending?.id !== input.expectedDeliveryId)
      throw new Error('Pending delivery changed; refresh operations before retrying')
    let delivery:Delivery
    if (pending) {
      delivery = pending
    } else {
      if (!('payload' in input) && (input.type === 'weekly' || input.type === 'scheduler_alert')) return null
      if ('platform' in input && input.platform === 'strava') throw new Error('Strava delivery is retired')
      let deliveryKey = `${input.type}:${input.userId}`
      if (input.type === 'scheduler_alert') {
        if (!('incidentId' in input) || !input.incidentId || !/^[0-9a-f-]{36}$/i.test(input.incidentId)) throw new Error('Scheduler alert requires an incident identifier')
        deliveryKey += `:${input.incidentId}`
      }
      if (input.type === 'weekly') {
        if (!('timeZone' in input) || !input.timeZone) throw new Error('Weekly delivery requires a time zone')
        deliveryKey = `weekly:${input.userId}:${localDate(new Date(),input.timeZone)}`
      }
      const { data:existing,error:existingError } = await db.from('email_deliveries').select('status,provider_id').eq('delivery_key',deliveryKey).maybeSingle()
      if (existingError) throw new Error(`Failed to check email delivery: ${existingError.message}`)
      if (existing?.status === 'sent') return { status:'skipped',messageId:existing.provider_id }
      if (existing?.status === 'suppressed') return { status:'suppressed',messageId:null }
      let historyQuery = db.from('email_history').select('id').eq('user_id',input.userId).eq('status','sent')
      if (input.type === 'weekly') {
        historyQuery = historyQuery.or(PLAN_EMAIL_HISTORY_FILTER).gte('sent_at',new Date(Date.now() - 23 * 3600000).toISOString())
      } else if (input.type === 'first_week') {
        // Legacy plan receipts cannot distinguish first-week from weekly mail; do not reintroduce an existing runner.
        historyQuery = historyQuery.or('message_type.in.(weekly,first_week),and(message_type.is.null,platform.in.(garmin,strava))')
      } else if (input.type.startsWith('nudge_') || input.type === 'garmin_migration') {
        const note = input.type === 'garmin_migration' ? 'migration_notification' : input.type
        historyQuery = historyQuery.or(`message_type.eq.${input.type},and(message_type.is.null,error_message.eq.${note})`)
      } else historyQuery = historyQuery.eq('message_type',input.type)
      const { data:history,error:historyError } = await historyQuery.limit(1)
      if (historyError) throw new Error(`Failed to check email history: ${historyError.message}`)
      if (history?.length && input.type !== 'scheduler_alert') return { status:'skipped',messageId:null }
      if (!('payload' in input)) return null
      const { data:created,error:createError } = await db.from('email_deliveries').insert({
        user_id:input.userId,delivery_key:deliveryKey,message_type:input.type,
        platform:input.platform,history_note:input.note || null,payload:input.payload,
      }).select(columns).single()
      if (createError) throw new Error(`Failed to prepare email delivery: ${createError.message}`)
      delivery = created
    }

    deliveryId = delivery.id
    if (delivery.platform === 'strava') throw new Error('Retired Strava delivery requires operator reconciliation')
    // Resend retains idempotency keys for 24 hours; never blind-retry an ambiguous older send.
    if (Date.now() - new Date(delivery.first_attempt_at).getTime() >= 23 * 3600000)
      throw new Error('Pending email exceeds the safe idempotency window; operator review required')
    if (!isEmailPayload(delivery.payload)) throw new Error('Pending email has invalid frozen content; operator review required')
    if (pending && input.type !== 'signup_notification') {
      const { data:profile,error } = await db.from('user_profiles').select('email').eq('id',input.userId).maybeSingle()
      if (error) throw new Error(`Failed to verify pending email recipient: ${error.message}`)
      if (!profile || profile.email !== delivery.payload.to)
        throw new Error('Pending email recipient changed; operator review required')
    }
    const { data:allowed,error:preflightError } = await db.rpc('prepare_fitness_email_send',{ p_delivery_id:delivery.id,p_owner:owner })
    if (preflightError) throw new Error(`Failed to verify recipient suppression: ${preflightError.message}`)
    if (allowed === false) return { status:'suppressed',messageId:null }
    if (allowed !== true) throw new Error('Invalid recipient suppression decision; no message sent')
    const providerId = await sendEmail(delivery.payload,delivery.delivery_key)
    const { error:completeError } = await db.rpc('complete_fitness_email',{ p_delivery_id:delivery.id,p_owner:owner,p_provider_id:providerId })
    if (completeError) throw new Error(`Email accepted but receipt persistence failed; retry will reuse the same delivery key: ${completeError.message}`)
    return { status:'sent',messageId:providerId }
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
