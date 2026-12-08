import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import type { GarminOAuthTokens } from '@/lib/platforms/interface'
import { freshGarminTokens } from '@/lib/platforms/garmin/tokens'
import { getWebhookHealthData } from '@/lib/platforms/garmin/webhook-data'
import { GARMIN_DATASETS,getGarminDataset,verifyGarminSyncIdentity,type GarminDataset } from '@/lib/platforms/garmin/sync'
import { ProviderHttpError } from '@/lib/platforms/http'
import { DEFAULT_TIME_ZONE,addCalendarDays,localDate } from '@/lib/dates'
import { activityToCandidate,dailyDataToCandidates } from './normalizers'
import { serializeFitnessCandidate } from './ingestion'
import { measuredDailyDates } from './freshness'

type SyncJob = Database['public']['Tables']['fitness_sync_jobs']['Row']
const DAY = 86400
export class FitnessSyncBusyError extends Error {}

function safeFailureCode(error:unknown):string {
  if (error instanceof ProviderHttpError) return error.status === 401 ? 'provider_unauthorized' : error.status === 403 ? 'provider_forbidden' : error.status === 429 ? 'provider_rate_limited' : 'provider_unavailable'
  const message = error instanceof Error ? error.message : ''
  if (/do not match verified sync routing/.test(message)) return 'identity_mismatch'
  if (/Garmin token refresh failed:/.test(message)) return 'credential_refresh_rejected'
  if (/authenticate data|decrypt|ENCRYPTION_KEY|initialization vector|auth tag/i.test(message)) return 'credential_unreadable'
  if (/persist refreshed|save_refreshed_fitness_tokens/.test(message)) return 'credential_persistence_failed'
  if (/OAuth|credentials|refreshing this connection/.test(message)) return 'credential_unavailable'
  if (/webhooks|time zone/.test(message)) return 'source_read_failed'
  if (/checkpoint/.test(message)) return 'checkpoint_failed'
  return 'sync_failed'
}

function failure(error:unknown) {
  if (error instanceof ProviderHttpError) return {
    code:error.status === 401 ? 'unauthorized' : error.status === 403 ? 'forbidden' : error.status === 429 ? 'rate_limited' : 'unavailable',
    retry:Math.min(2147483647,Math.max(900,Math.ceil((error.retryAfterMilliseconds || 0)/1000))),
  }
  return { code:'unavailable',retry:900 }
}
const iso = (seconds:number) => new Date(seconds * 1000).toISOString()
export function uploadWindows(start:number,end:number) {
  const windows:Array<{ start:number; end:number }> = []
  for (let cursor = start;cursor < end;cursor += DAY) windows.push({ start:cursor,end:Math.min(cursor+DAY,end) })
  return windows
}

async function performSync(db:SupabaseClient<Database>,job:SyncJob,deadline:number) {
  let usable = false,hadErrors = false,fatal = false
  const signal = AbortSignal.timeout(Math.max(1,Math.min(150000,deadline-Date.now()-15000)))
  const noteError = async (code:string) => {
    const { error } = await db.rpc('note_fitness_sync_error',{ p_job_id:job.id,p_owner:job.owner,p_code:code }).abortSignal(AbortSignal.timeout(10000))
    if (error) throw new Error(`Failed to persist sync diagnosis: ${error.message}`)
  }
  try {
    const [{ data:profile,error:profileError },states,push,authorization] = await Promise.all([
      db.from('user_profiles').select('timezone').eq('id',job.user_id).abortSignal(signal).single(),
      db.from('fitness_dataset_sync').select('*').eq('user_id',job.user_id).abortSignal(signal),
      getWebhookHealthData(db,job.user_id,3,{ signal,processedOnly:true,garminUserId:job.garmin_user_id }),
      freshGarminTokens(db,job.user_id,job.connection_id).then(tokens => ({ tokens,error:null }),error => ({ tokens:undefined,error })),
    ])
    if (profileError) throw new Error(`Failed to read sync time zone: ${profileError.message}`)
    if (states.error) throw new Error(`Failed to read dataset checkpoints: ${states.error.message}`)
    const timeZone = profile.timezone || DEFAULT_TIME_ZONE,cutoff = Math.floor(Date.parse(job.started_at)/1000)
    const today = localDate(new Date(cutoff * 1000),timeZone),recentDate = addCalendarDays(today,-2)
    const recent = (dates:string[]) => dates.some(date => date >= recentDate && date <= today)
    const pushed:Record<GarminDataset,boolean> = {
      activities:push.activities.some(item => item.date.getTime() >= (cutoff - 2*DAY)*1000 && item.date.getTime() <= cutoff*1000),
      sleep:recent(push.sleep.map(item => item.date)),daily:recent(measuredDailyDates({ ...push,activities:[],sleep:[] })),
    }
    usable = Object.values(pushed).some(Boolean) || states.data.some(state => state.pull_status === 'pulled' && state.last_success_at && Date.parse(state.last_success_at) >= Date.now()-900000)
    const tokens:GarminOAuthTokens | undefined = authorization.tokens,authFailure:unknown = authorization.error
    if (tokens && tokens.user_id !== job.garmin_user_id) await verifyGarminSyncIdentity(tokens,job.garmin_user_id,signal)
    if (authFailure) await noteError(safeFailureCode(authFailure))
    const outcomes = await Promise.allSettled(GARMIN_DATASETS.map(async dataset => {
      const state = states.data.find(item => item.dataset === dataset)
      if (!state) throw new Error('Missing durable dataset checkpoint')
      const now = Date.now(),liveDue = (job.mode === 'foreground' || state.pull_failures < 8) && Date.parse(state.next_pull_at) <= now
      let liveFailed = false
      const phases = ['live','history'] as const
      for (const phase of phases) {
        if (phase === 'live' && !liveDue) { hadErrors ||= state.pull_status !== 'pulled';continue }
        if (phase === 'history' && (job.mode !== 'reconcile' || liveFailed || state.reconcile_failures >= 8 || Date.parse(state.next_reconcile_at) > now)) continue
        const start = phase === 'history' ? Math.max(cutoff-35*DAY,state.reconcile_cursor ? Math.floor(Date.parse(state.reconcile_cursor)/1000) : cutoff-35*DAY)
          : Math.max(cutoff-7*DAY,state.live_cursor ? Math.floor(Date.parse(state.live_cursor)/1000)-3600 : cutoff-7*DAY)
        const end = phase === 'history' ? Math.min(start+DAY,cutoff-DAY) : job.mode === 'reconcile' ? Math.min(start+DAY,cutoff) : cutoff
        for (const window of uploadWindows(start,end)) {
          const args = { p_job_id:job.id,p_owner:job.owner,p_dataset:dataset,p_phase:phase,p_start:iso(window.start),p_end:iso(window.end) }
          let data:Awaited<ReturnType<typeof getGarminDataset>>
          try {
            if (!tokens) throw authFailure || new Error('Garmin credentials unavailable')
            signal.throwIfAborted()
            data = await getGarminDataset(tokens,dataset,window,signal)
          } catch (error) {
            if (!authFailure) await noteError(safeFailureCode(error))
            const reason = failure(error)
            const { error:recordError } = await db.rpc('fail_fitness_sync_window',{ ...args,p_error:reason.code,p_recent_push:pushed[dataset],p_retry_seconds:reason.retry }).abortSignal(AbortSignal.timeout(10000))
            if (recordError) throw new Error(`Failed to persist dataset failure: ${recordError.message}`)
            hadErrors = true;liveFailed = phase === 'live';break
          }
          try {
            const candidates = dataset === 'activities' ? data.activities.map(item => activityToCandidate(item,'garmin'))
              : dailyDataToCandidates('garmin',data.sleep,data.heartRate,data.dailySummaries,data.vo2max)
            const records = candidates.map(serializeFitnessCandidate)
            const { error } = await db.rpc('commit_fitness_sync_window',{ ...args,p_records:records }).abortSignal(AbortSignal.timeout(20000))
            if (error) throw new Error(error.message)
            if (phase === 'live') usable = true
          } catch (error) {
            await noteError('canonical_write_failed')
            console.error('Canonical sync window could not commit',{ dataset,phase,error:error instanceof Error ? error.message : 'Invalid canonical data' })
            const { error:recordError } = await db.rpc('fail_fitness_sync_window',{ ...args,p_error:'ingestion_failed',p_recent_push:pushed[dataset],p_retry_seconds:900 }).abortSignal(AbortSignal.timeout(10000))
            if (recordError) throw new Error(`Failed to record canonical sync failure: ${recordError.message}`)
            fatal = true;hadErrors = true;liveFailed = phase === 'live';break
          }
        }
      }
    }))
    const rejected = outcomes.find(outcome => outcome.status === 'rejected')
    if (rejected?.status === 'rejected') throw rejected.reason
  } catch (error) {
    console.error('Shared fitness sync failed',error instanceof Error ? error.message : 'Unknown sync failure')
    await noteError(safeFailureCode(error))
    fatal = true;hadErrors = true
  }
  const { data:finished,error } = await db.rpc('finish_fitness_sync',{ p_job_id:job.id,p_owner:job.owner,p_usable:usable,p_had_errors:hadErrors,p_fatal:fatal }).abortSignal(AbortSignal.timeout(10000)).single<SyncJob>()
  if (error) throw new Error(`Failed to finalize shared fitness sync: ${error.message}`)
  return finished
}

export async function syncUserFitnessData(db:SupabaseClient<Database>,userId:string,mode:'foreground' | 'reconcile' = 'foreground',deadline = Date.now()+210000):Promise<void> {
  const { data:connection,error:connectionError } = await db.from('platform_connections').select('id').eq('user_id',userId).eq('status','active').eq('platform','garmin').abortSignal(AbortSignal.timeout(10000)).maybeSingle()
  if (connectionError) throw new Error(`Failed to verify sync connection: ${connectionError.message}`)
  if (connection) {
    const owner = randomUUID()
    const { data:claimed,error } = await db.rpc('claim_fitness_sync',{ p_user_id:userId,p_owner:owner,p_mode:mode }).abortSignal(AbortSignal.timeout(10000)).single()
    if (error) throw new Error(`Failed to claim shared fitness sync: ${error.message}`)
    let job = claimed
    if (job.owner === owner) job = await performSync(db,job,deadline)
    else {
      const joinDeadline = Math.min(deadline,Date.now()+15000,Date.parse(job.expires_at)+1000)
      while (job.status === 'running') {
        if (Date.now() >= joinDeadline) throw new FitnessSyncBusyError('A shared fitness sync is still processing or expired; retry shortly')
        await new Promise(resolve => setTimeout(resolve,1000))
        const { data:current,error } = await db.from('fitness_sync_jobs').select('*').eq('id',job.id).eq('user_id',userId).abortSignal(AbortSignal.timeout(5000)).single()
        if (error) throw new Error(`Failed to join shared fitness sync: ${error.message}`)
        job = current
      }
    }
    if (!job.usable || job.status === 'abandoned') throw new Error('Fitness sync could not verify current data; review the per-data-type sync status')
  }
  const since = new Date(Date.now() - 43 * 86400000)
  const { data:profile,error:profileError } = await db.from('user_profiles').select('timezone').eq('id',userId).single()
  if (profileError) throw new Error(`Failed to read sync time zone: ${profileError.message}`)
  const pending = await Promise.all([
    db.from('apple_health_workouts').select('id',{ count:'exact',head:true }).eq('user_id',userId).eq('canonical_processed',false).gte('start_time',since.toISOString()),
    db.from('apple_health_daily_metrics').select('id',{ count:'exact',head:true }).eq('user_id',userId).eq('canonical_processed',false).gte('date',localDate(since,profile.timezone || DEFAULT_TIME_ZONE)),
  ])
  for (const result of pending) {
    if (result.error) throw new Error(`Failed to verify Apple ingestion state: ${result.error.message}`)
    if (result.count) throw new Error('Recent Apple Health uploads are awaiting canonical ingestion; retry after background processing')
  }
}

export async function reconcileFitnessData(db:SupabaseClient<Database>) {
  const { data:users,error } = await db.rpc('fitness_reconciliation_due',{ p_limit:2 })
  if (error) throw new Error(`Failed to read reconciliation schedule: ${error.message}`)
  const results = { checked:0,partial:0,failed:0,deferred:0 },deadline = Date.now()+210000
  for (const user of users) {
    if (Date.now() >= deadline-45000) { results.deferred++;continue }
    try {
      await syncUserFitnessData(db,user.user_id,'reconcile',deadline)
      const { data:job,error } = await db.from('fitness_sync_jobs').select('status').eq('user_id',user.user_id).order('started_at',{ ascending:false }).limit(1).single()
      if (error) throw new Error(`Failed to verify reconciliation completion: ${error.message}`)
      if (job.status === 'partial') results.partial++
      else results.checked++
    } catch (error) { console.error('Reconciliation remains incomplete',error instanceof Error ? error.message : 'Unknown failure');results.failed++ }
  }
  return results
}
