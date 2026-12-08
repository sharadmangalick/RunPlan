/**
 * Garmin Webhook Data Reader
 *
 * Reads health data from stored Garmin webhook deliveries in Supabase and
 * normalizes it into the same AllPlatformData format used by the pull API.
 *
 * Source-of-truth field mapping (per Garmin Health API as observed
 * 2026-04-27):
 *
 * - `daily_summary` (Garmin "dailies"): steps, distances, calories,
 *   stress (averageStressLevel), active/vigorous minutes. Does NOT
 *   contain restingHeartRate or bodyBatteryHighestValue despite the
 *   webhook name.
 * - `sleep` (Garmin "sleeps"): full sleep durations + sleep scores.
 * - `health_snapshot` (Garmin "healthSnapshot"): aggregate min/avg/max
 *   for resting HR plus body battery readings; this is where RHR + BB
 *   actually live for our purposes.
 * - `heart_rate` (Garmin "epochs"): 15-minute activity intensity
 *   buckets — no HR value despite the label. Ignored here.
 * - `user_metrics`: VO2 max + fitness age. Reserved for future use.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  SleepData,
  DailySummary,
  HeartRateData,
  AllPlatformData,
  VO2MaxData,
  Activity,
} from '../interface'
import { metersToMiles, normalizeActivityType, formatPace, secondsToMinutes } from '../interface'
import { log } from '@/lib/logging'
import type { GarminSleepRaw, GarminDailyStatsRaw } from './client'

interface HealthSnapshotSummary {
  summaryType?: string
  minValue?: number
  maxValue?: number
  avgValue?: number
}

interface HealthSnapshotPayload {
  calendarDate?: string
  startTimeInSeconds?: number
  summaries?: HealthSnapshotSummary[]
  bodyBatteryHigh?: number
  bodyBatteryLow?: number
  bodyBatteryAverage?: number
  bodyBatteryCharged?: number
  bodyBatteryDrained?: number
  restingHeartRate?: number
}

interface UserMetricsPayload {
  calendarDate?: string
  vo2Max?: number
  vo2MaxRunning?: number
  fitnessAge?: number
}

interface StressWebhookPayload {
  calendarDate?: string
  // Per-second stress (0–100) keyed by offset-from-startTime in seconds
  timeOffsetStressLevelValues?: Record<string, number>
  // Per-second body battery (0–100) keyed by offset-from-startTime in seconds.
  // This is the primary source of body battery data — Garmin doesn't ship a
  // standalone body_battery webhook event; BB is only delivered as part of
  // the stress payload.
  timeOffsetBodyBatteryValues?: Record<string, number>
  // Coarse impact events (e.g. SLEEP +81, ACTIVITY -8). Sum of positives ≈
  // total charged for the day; absolute sum of negatives ≈ total drained.
  bodyBatteryActivityEvents?: Array<{
    eventType?: string
    bodyBatteryImpact?: number
  }>
}

/**
 * Derive resting heart rate from a daily_summary's per-second HR samples.
 * Garmin's published definition of RHR is "the average of the 30 lowest
 * consecutive heart rate values during the day"; sorting all samples and
 * taking the lowest 30 is a close approximation since the lowest values
 * naturally cluster during overnight sleep.
 *
 * Returns null when there isn't enough data (some users / older devices
 * deliver dailies without HR sample arrays).
 */
function deriveRestingHrFromSamples(samples: unknown): number | null {
  if (!samples || typeof samples !== 'object') return null
  const vals = Object.values(samples as Record<string, unknown>)
    .filter((v): v is number => typeof v === 'number' && v > 0)
  if (vals.length < 30) return null
  vals.sort((a, b) => a - b)
  const lowest30 = vals.slice(0, 30)
  return Math.round(lowest30.reduce((a, b) => a + b, 0) / 30)
}

function readBodyBatteryFromStress(p: StressWebhookPayload): {
  date: string
  high?: number
  low?: number
  charged?: number
  drained?: number
} | null {
  const date = p.calendarDate
  if (!date) return null
  const bbValues = p.timeOffsetBodyBatteryValues
  let high: number | undefined
  let low: number | undefined
  if (bbValues && typeof bbValues === 'object') {
    const vals = Object.values(bbValues).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100)
    if (vals.length > 0) {
      high = Math.max(...vals)
      low = Math.min(...vals)
    }
  }
  let charged: number | undefined
  let drained: number | undefined
  if (Array.isArray(p.bodyBatteryActivityEvents)) {
    let chargedSum = 0
    let drainedSum = 0
    for (const event of p.bodyBatteryActivityEvents) {
      const impact = event.bodyBatteryImpact
      if (typeof impact !== 'number') continue
      if (impact > 0) chargedSum += impact
      else drainedSum += -impact
    }
    if (chargedSum > 0) charged = chargedSum
    if (drainedSum > 0) drained = drainedSum
  }
  if (high === undefined && low === undefined && charged === undefined && drained === undefined) {
    return null
  }
  return { date, high, low, charged, drained }
}

interface ActivityWebhookPayload {
  activityId?: number | string
  activityName?: string
  activityType?: string
  startTimeInSeconds?: number
  durationInSeconds?: number
  distanceInMeters?: number
  activeKilocalories?: number
  averageHeartRateInBeatsPerMinute?: number
  maxHeartRateInBeatsPerMinute?: number
  averageRunCadenceInStepsPerMinute?: number
  totalElevationGainInMeters?: number
  deviceName?: string
}

type StoredWebhookPayload = ActivityWebhookPayload & HealthSnapshotPayload & UserMetricsPayload
  & StressWebhookPayload & GarminSleepRaw & GarminDailyStatsRaw & {
    overallSleepScore?: number | { value?: number }
    timeOffsetHeartRateSamples?: Record<string, number>
  }

function normalizeWebhookActivity(p: ActivityWebhookPayload): Activity | null {
  if (!p.activityId || !p.startTimeInSeconds || !Number.isFinite(p.startTimeInSeconds) || !p.durationInSeconds || !Number.isFinite(p.durationInSeconds) || p.durationInSeconds < 0) {
    log('warn','Garmin activity is missing a valid identity, UTC start, or duration',{ activityId:p.activityId })
    return null
  }
  const distanceMiles = metersToMiles(p.distanceInMeters || 0)
  const durationMinutes = secondsToMinutes(p.durationInSeconds || 0)
  return {
    id: String(p.activityId),
    date: new Date(p.startTimeInSeconds * 1000),
    type: normalizeActivityType((p.activityType || 'other').toLowerCase()),
    name: p.activityName || 'Activity',
    distance_miles: distanceMiles,
    duration_minutes: durationMinutes,
    avg_pace_per_mile: formatPace(durationMinutes, distanceMiles),
    avg_hr: p.averageHeartRateInBeatsPerMinute,
    max_hr: p.maxHeartRateInBeatsPerMinute,
    elevation_gain_ft: p.totalElevationGainInMeters
      ? Math.round(p.totalElevationGainInMeters * 3.28084)
      : undefined,
    calories: p.activeKilocalories,
    avg_cadence: p.averageRunCadenceInStepsPerMinute,
    device_name: p.deviceName,
  }
}

/**
 * Read Garmin health data from webhook deliveries stored in Supabase.
 * Returns normalized sleep, daily summary, heart rate, and VO2 max data.
 */
export async function getWebhookHealthData(
  supabase: SupabaseClient,
  userId: string,
  days: number,
  options:{ signal?:AbortSignal;processedOnly?:boolean;garminUserId?:string } = {},
): Promise<{
  sleep: SleepData[]
  dailySummaries: DailySummary[]
  heartRate: HeartRateData[]
  vo2max: VO2MaxData[]
  activities: Activity[]
}> {
  const since = new Date()
  since.setDate(since.getDate() - days)

  const webhooks: Array<{ webhook_type: string; payload: StoredWebhookPayload; created_at: string }> = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    if (offset >= 50000) throw new Error('Garmin webhook read exceeded its bounded page limit')
    let query = supabase
      .from('garmin_webhook_deliveries')
      .select('webhook_type, payload, created_at')
      .eq('user_id', userId)
      .in('webhook_type', ['sleep', 'daily_summary', 'health_snapshot', 'user_metrics', 'activity', 'stress'])
      .gte('created_at', since.toISOString())
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .abortSignal(options.signal || AbortSignal.timeout(15000))
    if (options.processedOnly) query = query.eq('processed',true).eq('processing_status','processed')
    if (options.garminUserId) query = query.eq('garmin_user_id',options.garminUserId)
    const { data,error } = await query
      .range(offset, offset + pageSize - 1)

    if (error) {
      log('error', 'Failed to read webhook deliveries', { error, userId })
      throw new Error(`Failed to read Garmin webhooks: ${error.message}`)
    }
    webhooks.push(...(data || []))
    if (!data || data.length < pageSize) break
  }

  return normalizeWebhookDeliveries(webhooks)
}

export function normalizeWebhookDeliveries(webhooks: Array<{ webhook_type: string; payload: StoredWebhookPayload; created_at: string }>): AllPlatformData & { vo2max: VO2MaxData[] } {
  if (webhooks.length === 0) {
    return { sleep: [], dailySummaries: [], heartRate: [], vo2max: [], activities: [] }
  }

  const sleep: SleepData[] = []
  const dailySummaries: DailySummary[] = []
  const heartRate: HeartRateData[] = []
  const vo2max: VO2MaxData[] = []
  const activities: Activity[] = []

  // Deduplicate by date (newest webhook first due to order above)
  const seenSleepDates = new Set<string>()
  const seenDailyDates = new Set<string>()
  const seenHRDates = new Set<string>()
  const seenVO2Dates = new Set<string>()
  const seenStressDates = new Set<string>()
  // Activities are deduped by activityId, not date — a user can do multiple
  // runs on the same day.
  const seenActivityIds = new Set<string>()

  for (const webhook of webhooks) {
    const p = webhook.payload
    if (!p) continue

    switch (webhook.webhook_type) {
      case 'sleep': {
        const date = p.calendarDate || ''
        if (!date || seenSleepDates.has(date)) break
        seenSleepDates.add(date)

        if (p.durationInSeconds) {
          sleep.push({
            date,
            total_sleep_hours: (p.durationInSeconds || 0) / 3600,
            deep_sleep_hours: (p.deepSleepDurationInSeconds || 0) / 3600,
            light_sleep_hours: (p.lightSleepDurationInSeconds || 0) / 3600,
            rem_sleep_hours: (p.remSleepInSeconds || 0) / 3600,
            awake_hours: (p.awakeDurationInSeconds || 0) / 3600,
            sleep_score: (typeof p.overallSleepScore === 'number' ? p.overallSleepScore : p.overallSleepScore?.value) ?? p.sleepScores?.overall?.value,
          })
        }
        break
      }
      case 'daily_summary': {
        const date = p.calendarDate || ''
        if (!date) break

        if (!seenDailyDates.has(date)) {
          seenDailyDates.add(date)
          // Body battery does NOT live in this payload despite the webhook
          // name — that comes from the stress payload. RHR is derived
          // separately below from the HR samples array.
          dailySummaries.push({
            date,
            steps: p.steps,
            total_distance_miles: p.distanceInMeters != null ? metersToMiles(p.distanceInMeters) : undefined,
            active_calories: p.activeKilocalories,
            total_calories: p.bmrKilocalories != null && p.activeKilocalories != null ? p.bmrKilocalories + p.activeKilocalories : undefined,
            sedentary_minutes: undefined,
            active_minutes: p.activeTimeInSeconds != null ? Math.round(p.activeTimeInSeconds / 60) : undefined,
            vigorous_minutes: p.vigorousIntensityDurationInSeconds != null
              ? Math.round(p.vigorousIntensityDurationInSeconds / 60)
              : undefined,
            stress_level: p.averageStressLevel != null && p.averageStressLevel >= 0 && p.averageStressLevel <= 100 ? p.averageStressLevel : undefined,
          })
        }

        // RHR derivation: works automatically once a day, no Health Snapshot
        // required. See deriveRestingHrFromSamples for the methodology.
        if (!seenHRDates.has(date) || (p.restingHeartRate != null && heartRate.find(hr => hr.date === date)?.resting_hr_estimated)) {
          const restingHr = p.restingHeartRate ?? deriveRestingHrFromSamples(p.timeOffsetHeartRateSamples)
          if (restingHr && restingHr > 0) {
            seenHRDates.add(date)
            const existing = heartRate.findIndex(hr => hr.date === date)
            const reading = { date,resting_hr:restingHr,resting_hr_estimated:p.restingHeartRate == null }
            if (existing < 0) heartRate.push(reading)
            else heartRate[existing] = reading
          }
        }
        break
      }
      case 'health_snapshot': {
        const snapshot = p as HealthSnapshotPayload
        const date = snapshot.calendarDate || ''
        if (!date) break

        // Resting HR — Garmin embeds vitals in summaries[]; we accept
        // either the array form or a top-level field for forward compat.
        const hrSummary = snapshot.summaries?.find(s => s.summaryType?.toLowerCase().includes('heart_rate'))
        const restingHr = snapshot.restingHeartRate ?? hrSummary?.minValue
        const maxHr = hrSummary?.maxValue
        const avgHr = hrSummary?.avgValue

        if (restingHr && restingHr > 0 && (!seenHRDates.has(date) || (snapshot.restingHeartRate != null && heartRate.find(hr => hr.date === date)?.resting_hr_estimated))) {
          seenHRDates.add(date)
          const reading = {
            date,
            resting_hr: restingHr,
            resting_hr_estimated: snapshot.restingHeartRate == null,
            max_hr: maxHr,
            avg_hr: avgHr,
          }
          const existing = heartRate.findIndex(hr => hr.date === date)
          if (existing < 0) heartRate.push(reading)
          else heartRate[existing] = reading
        }

        // Body battery — both legacy (top-level fields) and current
        // (summaries[].summaryType === 'body_battery') shapes supported.
        const bbSummary = snapshot.summaries?.find(s => s.summaryType?.toLowerCase().includes('body_battery'))
        const bbHigh = snapshot.bodyBatteryHigh ?? bbSummary?.maxValue
        const bbLow = snapshot.bodyBatteryLow ?? bbSummary?.minValue
        const bbAvg = snapshot.bodyBatteryAverage ?? bbSummary?.avgValue

        if (bbHigh != null || bbLow != null || bbAvg != null) {
          // Build a partial dailySummary so the analyzer can read body battery.
          // If a daily_summary already exists for this date, mergeByDate
          // (called from mergeWithWebhookData) keeps both sources in sync.
          dailySummaries.push({
            date,
            body_battery_high: bbHigh,
            body_battery_low: bbLow,
            body_battery_charged: snapshot.bodyBatteryCharged,
            body_battery_drained: snapshot.bodyBatteryDrained,
          })
        }
        break
      }
      case 'user_metrics': {
        const metrics = p as UserMetricsPayload
        const date = metrics.calendarDate || ''
        const vo2 = metrics.vo2MaxRunning ?? metrics.vo2Max
        if (!date || !vo2 || vo2 <= 0 || seenVO2Dates.has(date)) break
        seenVO2Dates.add(date)
        vo2max.push({ date, vo2max: vo2 })
        break
      }
      case 'activity': {
        const aid = String(p.activityId ?? '')
        if (!aid || seenActivityIds.has(aid)) break
        seenActivityIds.add(aid)
        const activity = normalizeWebhookActivity(p as ActivityWebhookPayload)
        if (activity) activities.push(activity)
        break
      }
      case 'stress': {
        // Body battery is only delivered as part of the stress payload.
        const bb = readBodyBatteryFromStress(p as StressWebhookPayload)
        const stressReadings = Object.values((p as StressWebhookPayload).timeOffsetStressLevelValues || {}).filter(value => value >= 0 && value <= 100)
        const stressLevel = stressReadings.length ? Math.round(stressReadings.reduce((sum,value) => sum + value,0) / stressReadings.length) : undefined
        if (bb && !seenStressDates.has(bb.date)) {
          seenStressDates.add(bb.date)
          dailySummaries.push({
            date: bb.date,
            body_battery_high: bb.high,
            body_battery_low: bb.low,
            body_battery_charged: bb.charged,
            body_battery_drained: bb.drained,
            stress_level: stressLevel,
          })
        } else if (p.calendarDate && stressLevel != null && !seenStressDates.has(p.calendarDate)) {
          seenStressDates.add(p.calendarDate)
          dailySummaries.push({ date:p.calendarDate,stress_level:stressLevel })
        }
        break
      }
    }
  }

  log('info', 'Webhook health data loaded', {
    sleepDays: sleep.length,
    dailySummaryDays: dailySummaries.length,
    heartRateDays: heartRate.length,
    vo2maxDays: vo2max.length,
    activities: activities.length,
  })

  return { sleep,dailySummaries:mergeDailySummaries([],dailySummaries.slice().reverse()),heartRate,vo2max,activities }
}

/**
 * Merge by date: combine pull API data with webhook data, preferring webhook
 * entries when both sources have data for the same date.
 *
 * Special case: dailySummaries can be pushed by both daily_summary (steps,
 * stress) and health_snapshot (body battery). When duplicates by date occur
 * within webhook data alone, merge field-by-field rather than letting the
 * later one clobber the earlier.
 */
function mergeByDate<T extends { date: string }>(pullItems: T[], webhookItems: T[]): T[] {
  const byDate = new Map<string, T>()
  for (const item of pullItems) byDate.set(item.date, item)
  for (const item of webhookItems) {
    const existing = byDate.get(item.date)
    byDate.set(item.date, existing ? { ...existing, ...stripUndefined(item) } : item)
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v
  }
  return out
}

/**
 * Merge daily_summary + health_snapshot derived dailySummaries together,
 * then merge against pull API data.
 */
function mergeDailySummaries(
  pullItems: DailySummary[],
  webhookItems: DailySummary[],
): DailySummary[] {
  const byDate = new Map<string, DailySummary>()
  for (const item of pullItems) byDate.set(item.date, item)
  for (const item of webhookItems) {
    const existing = byDate.get(item.date)
    const fields = stripUndefined(item)
    // Body battery events have no step count; their placeholder zero is not a reading.
    const bodyBatteryOnly = item.steps === 0 && item.body_battery_high !== undefined
      && item.stress_level === undefined && item.total_distance_miles === undefined
    if (existing && bodyBatteryOnly) delete fields.steps
    byDate.set(item.date, existing
      ? { ...existing, ...fields }
      : item)
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Merge activities by activity id. A user can have multiple runs on
 * the same day, so date-keyed dedup is wrong here.
 */
function mergeActivitiesById(pullItems: Activity[], webhookItems: Activity[]): Activity[] {
  const byId = new Map<string, Activity>()
  for (const item of pullItems) byId.set(item.id, item)
  for (const item of webhookItems) {
    const existing = byId.get(item.id)
    byId.set(item.id, existing ? { ...existing, ...stripUndefined(item) } : item)
  }
  return Array.from(byId.values()).sort((a, b) => b.date.getTime() - a.date.getTime())
}

/**
 * Merge webhook health data into pull API data. Webhook data wins on
 * conflict but null/undefined fields don't clobber valid values.
 *
 * Activities are merged in too — Garmin's pull API can refuse to return
 * activities uploaded outside the current consent window
 * (`InvalidPullTokenException`), so the webhook delivery is often the
 * only record we have of those runs.
 */
export function mergeWithWebhookData(
  pullData: AllPlatformData,
  webhookData: {
    sleep: SleepData[]
    dailySummaries: DailySummary[]
    heartRate: HeartRateData[]
    vo2max?: VO2MaxData[]
    activities?: Activity[]
  },
): AllPlatformData {
  const heartRate = mergeByDate(pullData.heartRate,webhookData.heartRate)
  for (const measured of pullData.heartRate.filter(hr => !hr.resting_hr_estimated)) {
    const index = heartRate.findIndex(hr => hr.date === measured.date && hr.resting_hr_estimated)
    if (index >= 0) heartRate[index] = measured
  }
  return {
    ...pullData,
    activities: mergeActivitiesById(pullData.activities, webhookData.activities ?? []),
    sleep: mergeByDate(pullData.sleep, webhookData.sleep),
    dailySummaries: mergeDailySummaries(pullData.dailySummaries, webhookData.dailySummaries),
    heartRate,
    vo2max: mergeByDate(pullData.vo2max ?? [], webhookData.vo2max ?? []),
  }
}
