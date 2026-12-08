/**
 * Provider Normalizers
 *
 * Convert provider-specific data formats into canonical ActivityCandidate
 * and DailyMetricsCandidate shapes for the ingestion pipeline.
 */

import type { Activity, SleepData, HeartRateData, DailySummary, VO2MaxData } from '@/lib/platforms/interface'
import type { ActivityCandidate, DailyMetricsCandidate, ProviderName } from './deduplication'

function integerMetric(value: number | undefined): number | null {
  return value == null ? null : Math.round(value)
}

/**
 * Convert a platform Activity (from any adapter's getAllData) into an ActivityCandidate
 * suitable for the ingestion pipeline.
 */
export function activityToCandidate(
  activity: Activity,
  provider: ProviderName
): ActivityCandidate {
  const distanceMeters = activity.distance_miles * 1609.344
  const durationSeconds = Math.round(activity.duration_minutes * 60)

  // Calculate pace in seconds/km if we have distance
  let avgPaceSecondsPerKm: number | null = null
  if (activity.distance_miles > 0) {
    const distanceKm = activity.distance_miles * 1.60934
    avgPaceSecondsPerKm = durationSeconds / distanceKm
  }

  return {
    provider,
    source_activity_id: activity.id,
    activity_type: activity.type,
    start_time: activity.date,
    duration_seconds: durationSeconds,
    distance_meters: distanceMeters,
    avg_hr: integerMetric(activity.avg_hr),
    max_hr: integerMetric(activity.max_hr),
    elevation_gain_meters: activity.elevation_gain_ft != null ? activity.elevation_gain_ft / 3.28084 : null,
    avg_pace_seconds_per_km: avgPaceSecondsPerKm,
    active_calories: activity.calories ?? null,
    total_calories: null,
    avg_cadence: integerMetric(activity.avg_cadence),
    perceived_exertion: integerMetric(activity.perceived_exertion),
    aerobic_training_effect: activity.aerobic_training_effect ?? null,
    anaerobic_training_effect: activity.anaerobic_training_effect ?? null,
    device_name: activity.device_name || null,
    name: activity.name || null,
  }
}

/**
 * Convert platform daily data (sleep, HR, daily summaries, VO2max) into
 * DailyMetricsCandidate records grouped by date.
 */
export function dailyDataToCandidates(
  provider: ProviderName,
  sleep: SleepData[],
  heartRate: HeartRateData[],
  dailySummaries: DailySummary[],
  vo2max?: VO2MaxData[]
): DailyMetricsCandidate[] {
  // Collect all unique dates
  const dateSet = new Set<string>()
  sleep.forEach(s => dateSet.add(s.date))
  heartRate.forEach(h => dateSet.add(h.date))
  dailySummaries.forEach(d => dateSet.add(d.date))
  vo2max?.forEach(v => dateSet.add(v.date))

  // Index data by date
  const sleepByDate = new Map(sleep.map(s => [s.date, s]))
  const hrByDate = new Map(heartRate.map(h => [h.date, h]))
  const summaryByDate = new Map(dailySummaries.map(d => [d.date, d]))
  const vo2maxByDate = new Map((vo2max || []).map(v => [v.date, v]))

  const candidates: DailyMetricsCandidate[] = []
  const dates = Array.from(dateSet)

  for (let i = 0; i < dates.length; i++) {
    const date = dates[i]
    const s = sleepByDate.get(date)
    const h = hrByDate.get(date)
    const d = summaryByDate.get(date)
    const v = vo2maxByDate.get(date)

    candidates.push({
      provider,
      date,
      steps: integerMetric(d?.steps),
      total_distance_meters: d?.total_distance_miles != null ? d.total_distance_miles * 1609.344 : null,
      active_minutes: integerMetric(d?.active_minutes),
      vigorous_minutes: integerMetric(d?.vigorous_minutes),
      sedentary_minutes: integerMetric(d?.sedentary_minutes),
      active_calories: d?.active_calories ?? null,
      total_calories: d?.total_calories ?? null,
      resting_hr: integerMetric(h?.resting_hr),
      ...(h?.resting_hr != null ? { resting_hr_estimated: h.resting_hr_estimated ?? false } : {}),
      avg_hr: integerMetric(h?.avg_hr),
      max_hr: integerMetric(h?.max_hr),
      hrv: null,  // Not in current AllPlatformData; Apple Health will provide this
      total_sleep_seconds: s ? Math.round(s.total_sleep_hours * 3600) : null,
      deep_sleep_seconds: s ? Math.round(s.deep_sleep_hours * 3600) : null,
      light_sleep_seconds: s ? Math.round(s.light_sleep_hours * 3600) : null,
      rem_sleep_seconds: s ? Math.round(s.rem_sleep_hours * 3600) : null,
      awake_seconds: s ? Math.round(s.awake_hours * 3600) : null,
      sleep_score: integerMetric(s?.sleep_score),
      stress_level: integerMetric(d?.stress_level),
      body_battery_high: integerMetric(d?.body_battery_high),
      body_battery_low: integerMetric(d?.body_battery_low),
      body_battery_charged: integerMetric(d?.body_battery_charged),
      body_battery_drained: integerMetric(d?.body_battery_drained),
      vo2max: v?.vo2max || null,
      fitness_level: v?.fitness_level || null,
    })
  }

  return candidates
}
