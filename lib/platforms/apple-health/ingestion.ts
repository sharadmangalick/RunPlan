import type { SupabaseClient } from '@supabase/supabase-js'
import { ingestActivities, ingestDailyMetrics, assertIngestionSucceeded, type ActivityCandidate, type DailyMetricsCandidate } from '@/lib/data'
import { localDate } from '@/lib/dates'

export class UploadValidationError extends Error {}
type UploadRow = Record<string, unknown>

function object(value: unknown): UploadRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UploadValidationError('Expected an object')
  return value as UploadRow
}
function number(value: unknown, field: string, integer = false): number | null {
  if (value == null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new UploadValidationError(`Invalid ${field}`)
  return integer ? Math.round(value) : value
}
function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new UploadValidationError(`Invalid ${field}`)
  return value
}

export function parseAppleUpload(value: unknown, kind: 'workout' | 'daily'): UploadRow[] {
  if (!Array.isArray(value) || !value.length || value.length > (kind === 'workout' ? 200 : 90)) throw new UploadValidationError('Invalid upload batch size')
  const rows = new Map<string, UploadRow>()
  for (const input of value) {
    const raw = object(input)
    if (raw.source != null && raw.source !== 'apple_health') throw new UploadValidationError('Expected apple_health source')
    let row: UploadRow
    let key: string
    if (kind === 'workout') {
      key = text(raw.source_activity_id, 'source_activity_id')
      const start = text(raw.start_time, 'start_time')
      const instant = new Date(start)
      if (!/(Z|[+-]\d{2}:\d{2})$/.test(start) || !Number.isFinite(instant.getTime()) || instant.getTime() > Date.now() + 300000) throw new UploadValidationError('start_time must be a valid UTC/offset instant, not a local clock value')
      const duration = number(raw.duration_seconds, 'duration_seconds', true)
      if (duration == null) throw new UploadValidationError('duration_seconds is required')
      row = { source_activity_id: key, source: 'apple_health', start_time: instant.toISOString(), sport_type: raw.sport_type == null ? 'other' : text(raw.sport_type, 'sport_type'), duration_seconds: duration,
        distance_meters: number(raw.distance_meters,'distance_meters'), elevation_gain_meters: number(raw.elevation_gain_meters,'elevation_gain_meters'),
        avg_hr: number(raw.avg_hr,'avg_hr',true), max_hr: number(raw.max_hr,'max_hr',true), avg_pace_seconds_per_km: number(raw.avg_pace_seconds_per_km,'avg_pace_seconds_per_km'),
        active_energy_kcal: number(raw.active_energy_kcal,'active_energy_kcal'), workout_title: raw.workout_title == null ? null : text(raw.workout_title,'workout_title') }
    } else {
      key = text(raw.date,'date')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(new Date(key).getTime()) || new Date(key).toISOString().slice(0,10) !== key || key > localDate(new Date(), 'Pacific/Kiritimati')) throw new UploadValidationError('Invalid daily calendar date')
      row = { date:key, source:'apple_health', resting_hr:number(raw.resting_hr,'resting_hr',true), hrv:number(raw.hrv,'hrv'),
        sleep_duration_seconds:number(raw.sleep_duration_seconds,'sleep_duration_seconds',true), steps:number(raw.steps,'steps',true), active_energy_kcal:number(raw.active_energy_kcal,'active_energy_kcal') }
    }
    rows.set(key,row)
  }
  return Array.from(rows.values())
}

export async function processStoredAppleRow(supabase: SupabaseClient, kind: 'workout' | 'daily', row: UploadRow): Promise<void> {
  const userId = text(row.user_id, 'user_id')
  const observedAt = typeof row.synced_at === 'string' ? row.synced_at : undefined
  const table = kind === 'workout' ? 'apple_health_workouts' : 'apple_health_daily_metrics'
  let failure: string | null = null
  try {
    const [value] = parseAppleUpload([row],kind)
    if (kind === 'workout') {
      const types: Record<string,string> = { running:'run', walking:'walk', cycling:'bike', swimming:'swim', hiking:'hike', strength:'strength', run:'run', bike:'bike', walk:'walk', hike:'hike', swim:'swim' }
      const candidate: ActivityCandidate = {
        provider:'apple_health', source_activity_id:value.source_activity_id as string, activity_type:types[value.sport_type as string] || 'other', start_time:new Date(value.start_time as string),
        duration_seconds:value.duration_seconds as number, distance_meters:value.distance_meters as number | null, elevation_gain_meters:value.elevation_gain_meters as number | null,
        avg_hr:value.avg_hr as number | null,max_hr:value.max_hr as number | null, avg_pace_seconds_per_km:value.avg_pace_seconds_per_km as number | null,
        active_calories:value.active_energy_kcal as number | null,total_calories:null,avg_cadence:null,perceived_exertion:null,aerobic_training_effect:null,anaerobic_training_effect:null,device_name:null,name:value.workout_title as string | null,
      }
      assertIngestionSucceeded(await ingestActivities(supabase,userId,'apple_health',[candidate],observedAt))
    } else {
      const candidate: DailyMetricsCandidate = {
        provider:'apple_health',date:value.date as string,steps:value.steps as number | null,total_distance_meters:null,active_minutes:null,vigorous_minutes:null,sedentary_minutes:null,
        active_calories:value.active_energy_kcal as number | null,total_calories:null,resting_hr:value.resting_hr as number | null,resting_hr_estimated:false,avg_hr:null,max_hr:null,hrv:value.hrv as number | null,
        total_sleep_seconds:value.sleep_duration_seconds as number | null,deep_sleep_seconds:null,light_sleep_seconds:null,rem_sleep_seconds:null,awake_seconds:null,sleep_score:null,
        stress_level:null,body_battery_high:null,body_battery_low:null,body_battery_charged:null,body_battery_drained:null,vo2max:null,fitness_level:null,
      }
      assertIngestionSucceeded(await ingestDailyMetrics(supabase,userId,'apple_health',[candidate],observedAt))
    }
  } catch (error) { failure = error instanceof Error ? error.message : String(error) }
  const attempts = typeof row.canonical_attempts === 'number' ? row.canonical_attempts + 1 : 1
  let update = supabase.from(table).update({ canonical_processed: !failure, canonical_error:failure, canonical_attempts:attempts,
    canonical_next_attempt_at:new Date(Date.now() + Math.min(3600,60 * 2 ** Math.min(attempts,6)) * 1000).toISOString() }).eq('user_id',userId)
  update = kind === 'workout' ? update.eq('source_activity_id',row.source_activity_id) : update.eq('date',row.date)
  if (observedAt) update = update.eq('synced_at',observedAt)
  const { error } = await update
  if (error) throw new Error(`Failed to persist Apple ingestion outcome: ${error.message}`)
  if (failure) throw new Error(failure)
}
