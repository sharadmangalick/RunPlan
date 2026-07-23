/**
 * Provider Normalizers
 *
 * Convert provider-specific data formats into canonical ActivityCandidate
 * and DailyMetricsCandidate shapes for the ingestion pipeline.
 */

import type { Activity, SleepData, HeartRateData, DailySummary, VO2MaxData } from '@/lib/platforms/interface'
import type { ActivityCandidate, DailyMetricsCandidate, ProviderName } from './deduplication'

/**
 * Convert a platform Activity (from any adapter's getAllData) into an ActivityCandidate
 * suitable for the ingestion pipeline.
 */
export function activityToCandidate(
  activity: Activity,
  provider: ProviderName
): ActivityCandidate {
  const distanceMeters = activity.distance_miles * 1609.344
  const durationSeconds = activity.duration_minutes * 60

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
    distance_meters: distanceMeters || null,
    avg_hr: activity.avg_hr || null,
    max_hr: activity.max_hr || null,
    elevation_gain_meters: activity.elevation_gain_ft ? activity.elevation_gain_ft / 3.28084 : null,
    avg_pace_seconds_per_km: avgPaceSecondsPerKm,
    active_calories: activity.calories || null,
    total_calories: null,
    avg_cadence: activity.avg_cadence || null,
    perceived_exertion: activity.perceived_exertion || null,
    aerobic_training_effect: activity.aerobic_training_effect || null,
    anaerobic_training_effect: activity.anaerobic_training_effect || null,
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
      steps: d?.steps || null,
      total_distance_meters: d?.total_distance_miles ? d.total_distance_miles * 1609.344 : null,
      active_minutes: d?.active_minutes || null,
      vigorous_minutes: d?.vigorous_minutes || null,
      sedentary_minutes: d?.sedentary_minutes || null,
      active_calories: d?.active_calories || null,
      total_calories: d?.total_calories || null,
      resting_hr: h?.resting_hr || null,
      avg_hr: h?.avg_hr || null,
      max_hr: h?.max_hr || null,
      hrv: null,  // Not in current AllPlatformData; Apple Health will provide this
      total_sleep_seconds: s ? s.total_sleep_hours * 3600 : null,
      deep_sleep_seconds: s ? s.deep_sleep_hours * 3600 : null,
      light_sleep_seconds: s ? s.light_sleep_hours * 3600 : null,
      rem_sleep_seconds: s ? s.rem_sleep_hours * 3600 : null,
      awake_seconds: s ? s.awake_hours * 3600 : null,
      sleep_score: s?.sleep_score || null,
      stress_level: d?.stress_level || null,
      body_battery_high: d?.body_battery_high || null,
      body_battery_low: d?.body_battery_low || null,
      body_battery_charged: d?.body_battery_charged || null,
      body_battery_drained: d?.body_battery_drained || null,
      vo2max: v?.vo2max || null,
      fitness_level: v?.fitness_level || null,
    })
  }

  return candidates
}
