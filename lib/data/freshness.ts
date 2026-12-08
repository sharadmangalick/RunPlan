import type { AllPlatformData } from '@/lib/platforms/interface'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { addCalendarDays,localDate,DEFAULT_TIME_ZONE } from '@/lib/dates'

export interface SourceStatus {
  last_delivery_at:string | null
  last_ingested_at:string | null
  pending:number
  overdue:number
  quarantined:number
  reconnect_required:boolean
}
export interface DataFreshness {
  sync?:UserSyncStatus
  checkedAt:string
  status:'current' | 'limited' | 'stale' | 'processing' | 'attention'
  message:string
  latestActivityAt:string | null
  latestDailyDate:string | null
  coverage:{ start:string; end:string; knownDays:number; totalDays:number }
  source:SourceStatus | null
}
export interface DatasetSyncStatus {
  dataset:'activities' | 'sleep' | 'daily'
  pull_status:'unknown' | 'pulled' | 'push_only' | 'failed'
  last_attempt_at:string | null
  last_success_at:string | null
  upload_checked_through:string | null
  pull_error:string | null
  reconcile_cursor:string | null
  reconcile_status:'pending' | 'checked' | 'failed' | 'needs_attention'
  last_reconciled_at:string | null
  reconcile_error:string | null
  next_pull_at:string
  next_reconcile_at:string
  latestMeasurement?:string | null
}
export interface UserSyncStatus {
  job:{ id:string;status:string;mode:string;started_at:string;completed_at:string | null } | null
  datasets:DatasetSyncStatus[]
}
export function datasetSyncDescription(row:DatasetSyncStatus) {
  return {
    label:row.dataset === 'activities' ? 'Workouts' : row.dataset === 'sleep' ? 'Sleep' : 'Daily health',
    status:row.pull_status === 'pulled' ? 'Pull checked' : row.pull_status === 'push_only' ? 'Recent pushed data; pull unconfirmed'
      : row.pull_status === 'failed' ? 'Pull failed; data may be incomplete' : 'Pull not yet checked',
    history:row.reconcile_status === 'needs_attention' ? 'Automatic repair paused after repeated failures; manual refresh required'
      : row.reconcile_status === 'failed' ? 'Historical window failed; checkpoint retained'
      : row.reconcile_status === 'checked' ? 'Historical window checked' : 'Historical repair pending',
  }
}
const latest = (values:string[]) => values.sort().at(-1) || null
export function measuredDailyDates(data:AllPlatformData):string[] {
  const measuredHeartRate = data.heartRate.filter(row => row.avg_hr != null || row.max_hr != null || row.resting_hr != null && !row.resting_hr_estimated)
  return [...data.sleep,...measuredHeartRate,...data.dailySummaries].map(row => row.date)
}

export function describeDataFreshness(data:AllPlatformData,now = new Date(),source:SourceStatus | null = null,sync?:UserSyncStatus):DataFreshness {
  const timeZone = data.coverage?.timeZone || DEFAULT_TIME_ZONE
  const today = localDate(now,timeZone)
  const end = addCalendarDays(today,-1),start = addCalendarDays(today,-7)
  const knownDays = new Set((data.coverage?.completeDates || []).filter(date => date >= start && date <= end)).size
  const latestDailyDate = latest(measuredDailyDates(data).filter(date => date <= today))
  const latestActivityAt = latest(data.activities.filter(row => row.date.getTime() <= now.getTime()).map(row => row.date.toISOString()))
  const latestEvidence = latest([latestDailyDate,latestActivityAt ? localDate(new Date(latestActivityAt),timeZone) : null,...(data.coverage?.completeDates || [])].filter((date):date is string => !!date && date <= today))
  let status:DataFreshness['status'] = 'current'
  let message = 'Recent measurements are available. Activity totals are complete only for confirmed coverage days.'
  if (!latestEvidence || latestEvidence < addCalendarDays(today,-2)) {
    status = 'stale';message = 'Recent fitness data is missing. This plan is based on saved goals and older history, not a current recovery assessment.'
  } else if (knownDays < 7 || !latestDailyDate || latestDailyDate < addCalendarDays(today,-2)) {
    status = 'limited';message = 'Some activity days or recent health measurements are unconfirmed. Missing data is not treated as zero activity or good recovery.'
  }
  if (source?.pending) { status = 'processing';message = 'Received fitness uploads are still being processed. This plan reflects only measurements already imported.' }
  if (source && (source.overdue || source.quarantined || source.reconnect_required)) {
    status = 'attention';message = source.reconnect_required
      ? 'Garmin authorization needs attention. This plan may not include your latest measurements.'
      : 'Some fitness uploads need attention. This plan may be incomplete until those imports are resolved.'
  }
  if (sync?.job?.status === 'failed' || sync?.job?.status === 'abandoned') {
    status = 'attention';message = 'The shared fitness sync could not finish. This plan may not include the latest imports; review the data-type status before relying on it.'
  } else if (sync?.datasets.some(row => row.pull_status === 'failed' || row.pull_status === 'push_only')) {
    status = 'attention';message = 'Some Garmin data types could not be pulled. Recent sleep or health uploads do not confirm workout completeness. This plan uses only imported measurements.'
  } else if (sync?.job?.status === 'running' && status !== 'attention') {
    status = 'processing';message = 'A shared fitness sync is running. This plan reflects only measurements already imported.'
  }
  const typedSync = sync && { ...sync,datasets:sync.datasets.map(row => ({ ...row,latestMeasurement:row.dataset === 'activities' ? latestActivityAt
    : latest((row.dataset === 'sleep' ? data.sleep.map(item => item.date) : measuredDailyDates({ ...data,sleep:[] })).filter(date => date <= today)) })) }
  return { checkedAt:now.toISOString(),status,message,latestActivityAt,latestDailyDate,coverage:{ start,end,knownDays,totalDays:7 },source,...(typedSync ? { sync:typedSync } : {}) }
}

export async function getUserSyncStatus(db:SupabaseClient<Database>,userId:string):Promise<UserSyncStatus> {
  const { data:raw,error } = await db.rpc('fitness_user_sync_status',{ p_user_id:userId }).abortSignal(AbortSignal.timeout(15000))
  const data:unknown = raw
  if (error) throw new Error(`Failed to verify per-dataset sync status: ${error.message}`)
  const object = (value:unknown):value is Record<string,unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  const stamp = (value:unknown) => value === null || typeof value === 'string' && Number.isFinite(Date.parse(value))
  const validRow = (row:unknown):row is DatasetSyncStatus => object(row) && ['activities','sleep','daily'].includes(String(row.dataset))
    && ['unknown','pulled','push_only','failed'].includes(String(row.pull_status)) && ['pending','checked','failed','needs_attention'].includes(String(row.reconcile_status))
    && ['last_attempt_at','last_success_at','upload_checked_through','reconcile_cursor','last_reconciled_at'].every(key => stamp(row[key]))
    && typeof row.next_pull_at === 'string' && stamp(row.next_pull_at) && typeof row.next_reconcile_at === 'string' && stamp(row.next_reconcile_at)
    && ['pull_error','reconcile_error'].every(key => row[key] === null || typeof row[key] === 'string')
  if (!object(data) || !Array.isArray(data.datasets) || !data.datasets.every(validRow) || new Set(data.datasets.map(row => row.dataset)).size !== data.datasets.length
    || !(data.job === null || object(data.job) && typeof data.job.id === 'string' && ['running','complete','partial','failed','abandoned'].includes(String(data.job.status))
      && ['foreground','reconcile'].includes(String(data.job.mode)) && typeof data.job.started_at === 'string' && stamp(data.job.started_at) && stamp(data.job.completed_at)))
    throw new Error('Invalid per-dataset sync status')
  return { datasets:data.datasets,job:data.job === null ? null : { id:String(data.job.id),status:String(data.job.status),mode:String(data.job.mode),started_at:String(data.job.started_at),completed_at:data.job.completed_at === null ? null : String(data.job.completed_at) } }
}

function isSourceStatus(value:unknown):value is SourceStatus {
  const count = (input:unknown) => typeof input === 'number' && Number.isFinite(input) && input >= 0
  const stamp = (input:unknown) => input === null || typeof input === 'string' && Number.isFinite(Date.parse(input))
  return !!value && typeof value === 'object' && 'pending' in value && count(value.pending)
    && 'overdue' in value && count(value.overdue) && 'quarantined' in value && count(value.quarantined)
    && 'reconnect_required' in value && typeof value.reconnect_required === 'boolean'
    && 'last_delivery_at' in value && stamp(value.last_delivery_at) && 'last_ingested_at' in value && stamp(value.last_ingested_at)
}
export async function getUserSourceStatus(db:SupabaseClient<Database>,userId:string):Promise<SourceStatus> {
  const { data,error } = await db.rpc('fitness_user_source_status',{ p_user_id:userId }).abortSignal(AbortSignal.timeout(15000))
  if (error) throw new Error(`Failed to verify fitness import status: ${error.message}`)
  if (!isSourceStatus(data)) throw new Error('Invalid fitness import status')
  return data
}
