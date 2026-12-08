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
  checkedAt:string
  status:'current' | 'limited' | 'stale' | 'processing' | 'attention'
  message:string
  latestActivityAt:string | null
  latestDailyDate:string | null
  coverage:{ start:string; end:string; knownDays:number; totalDays:number }
  source:SourceStatus | null
}
const latest = (values:string[]) => values.sort().at(-1) || null
export function measuredDailyDates(data:AllPlatformData):string[] {
  const measuredHeartRate = data.heartRate.filter(row => row.avg_hr != null || row.max_hr != null || row.resting_hr != null && !row.resting_hr_estimated)
  return [...data.sleep,...measuredHeartRate,...data.dailySummaries].map(row => row.date)
}

export function describeDataFreshness(data:AllPlatformData,now = new Date(),source:SourceStatus | null = null):DataFreshness {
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
  return { checkedAt:now.toISOString(),status,message,latestActivityAt,latestDailyDate,coverage:{ start,end,knownDays,totalDays:7 },source }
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
