import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { getSourceHealth } from './source-health'
import { acquireLease,releaseLease } from './leases'
import { emailLeaseKey,isEmailType,isEmailPayload,resumeEmail } from '@/lib/emails/delivery'
import { verifyEmailReceipt } from '@/lib/emails/provider'
import { getSchedulerHealth } from './scheduler'
import { getEmailTransportHealth } from '@/lib/emails/events'

export async function requeueUpload(db:SupabaseClient<Database>,kind:string,id:string,actorId:string,reason:string) {
  const { error } = await db.rpc('requeue_fitness_upload',{ p_kind:kind,p_id:id,p_actor:actorId,p_reason:reason })
  if (error) throw new Error(error.message)
}

export async function getRecoveryOperations(db:SupabaseClient<Database>) {
  const [health,emails,garmin,workouts,daily,audit,scheduler,transport,sync,syncJobs] = await Promise.all([
    getSourceHealth(db),
    db.from('email_deliveries').select('id,user_id,message_type,first_attempt_at,last_error').eq('status','pending').order('first_attempt_at').limit(50),
    db.from('garmin_webhook_deliveries').select('id,user_id,webhook_type,created_at,attempts,processing_status,quarantine_reason,error_message')
      .eq('processed',false).in('processing_status',['failed','quarantined']).not('user_id','is',null).order('created_at',{ ascending:false }).limit(50),
    db.from('apple_health_workouts').select('id,user_id,synced_at,canonical_attempts,canonical_error').eq('canonical_processed',false).gt('canonical_attempts',0).order('synced_at',{ ascending:false }).limit(25),
    db.from('apple_health_daily_metrics').select('id,user_id,synced_at,canonical_attempts,canonical_error').eq('canonical_processed',false).gt('canonical_attempts',0).order('synced_at',{ ascending:false }).limit(25),
    db.from('fitness_recovery_audit').select('id,actor_id,action,target_id,reason,status,created_at').order('created_at',{ ascending:false }).limit(30),
    getSchedulerHealth(db),getEmailTransportHealth(db),
    db.from('fitness_dataset_sync').select('user_id,dataset,pull_status,last_attempt_at,last_success_at,pull_error,pull_failures,reconcile_status,reconcile_cursor,last_reconciled_at,reconcile_error,reconcile_failures,next_pull_at,next_reconcile_at').order('last_attempt_at',{ ascending:false,nullsFirst:false }).limit(50),
    db.from('fitness_sync_jobs').select('id,user_id,status,error_code,started_at,completed_at').order('started_at',{ ascending:false }).limit(20),
  ])
  for (const result of [emails,garmin,workouts,daily,audit,sync,syncJobs]) if (result.error) throw new Error(`Failed to load recovery operations: ${result.error.message}`)
  return { checkedAt:new Date().toISOString(),health,scheduler,transport,sync:sync.data || [],syncJobs:syncJobs.data || [],emails:emails.data || [],uploads:[
    ...(garmin.data || []).map(row => ({ id:row.id,user_id:row.user_id,kind:'garmin',received_at:row.created_at,attempts:row.attempts,state:row.quarantine_reason || row.processing_status || 'unknown',error:row.error_message })),
    ...(workouts.data || []).map(row => ({ id:row.id,user_id:row.user_id,kind:'apple_workout',received_at:row.synced_at,attempts:row.canonical_attempts,state:'import_failed',error:row.canonical_error })),
    ...(daily.data || []).map(row => ({ id:row.id,user_id:row.user_id,kind:'apple_daily',received_at:row.synced_at,attempts:row.canonical_attempts,state:'import_failed',error:row.canonical_error })),
  ],audit:audit.data || [] }
}

export async function recoverEmail(db:SupabaseClient<Database>,actorId:string,id:string,reason:string,providerId?:string) {
  const { data:delivery,error } = await db.from('email_deliveries').select('id,user_id,message_type,status,provider_id,first_attempt_at').eq('id',id).single()
  if (error) throw new Error(`Failed to load recovery delivery: ${error.message}`)
  if (delivery.status === 'sent') return { status:'skipped',messageId:delivery.provider_id }
  if (!isEmailType(delivery.message_type)) throw new Error('Unsupported delivery type')
  if (!providerId && Date.now() - Date.parse(delivery.first_attempt_at) >= 23 * 3600000)
    throw new Error('Safe retry window expired; verify a provider receipt instead. No message was sent.')
  if (!providerId && ['weekly','first_week'].includes(delivery.message_type)) {
    const { data:config,error } = await db.from('training_configs').select('email_enabled').eq('user_id',delivery.user_id).maybeSingle()
    if (error) throw new Error(`Failed to verify email preferences: ${error.message}`)
    if (!config?.email_enabled) throw new Error('Training email is disabled; no message was sent')
  }
  const { data:audit,error:auditError } = await db.from('fitness_recovery_audit').insert({ actor_id:actorId,action:providerId ? 'verify_email' : 'retry_email',target_id:id,reason }).select('id').single()
  if (auditError) throw new Error(`Failed to record recovery intent: ${auditError.message}`)
  let succeeded = false
  try {
    if (!providerId) {
      const result = await resumeEmail(db,delivery.user_id,delivery.message_type,id)
      if (!result || result.status === 'busy') throw new Error('Delivery is already processing; retry later')
      succeeded = true;return result
    }
    const key = emailLeaseKey(delivery.user_id,delivery.message_type)
    const owner = await acquireLease(db,key)
    if (!owner) throw new Error('Delivery is already processing; retry later')
    try {
      const { data:current,error } = await db.from('email_deliveries').select('status,payload,provider_id').eq('id',id).single()
      if (error) throw new Error(`Failed to recheck recovery delivery: ${error.message}`)
      if (current.status === 'sent') { succeeded = true;return { status:'skipped',messageId:current.provider_id } }
      if (!isEmailPayload(current.payload)) throw new Error('Frozen delivery is unavailable; operator investigation required')
      await verifyEmailReceipt(providerId,current.payload,delivery.first_attempt_at)
      const { error:completeError } = await db.rpc('complete_fitness_email',{ p_delivery_id:id,p_owner:owner,p_provider_id:providerId })
      if (completeError) throw new Error(`Failed to persist verified receipt: ${completeError.message}`)
      succeeded = true;return { status:'verified',messageId:providerId }
    } finally { await releaseLease(db,key,owner) }
  } finally {
    const { error } = await db.from('fitness_recovery_audit').update({ status:succeeded ? 'succeeded' : 'failed',completed_at:new Date().toISOString() }).eq('id',audit.id)
    if (error) throw new Error(`Failed to finalize recovery audit: ${error.message}`)
  }
}
