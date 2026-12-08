/**
 * Canonical Store — Read Layer
 *
 * Reads deduplicated/merged data from canonical tables and returns it
 * in the AllPlatformData format that the training planner expects.
 *
 * This replaces direct provider.getAllData() calls with a single
 * unified data source that already handles multi-provider deduplication.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  Activity,
  SleepData,
  HeartRateData,
  DailySummary,
  VO2MaxData,
  AllPlatformData,
} from '@/lib/platforms/interface'
import { formatPace } from '@/lib/platforms/interface'
import { DEFAULT_TIME_ZONE, localDate } from '@/lib/dates'
import { readAllPages } from './pagination'

/**
 * Fetch all canonical platform data for a user over a given number of days.
 * Returns the same AllPlatformData shape that adapters return, but
 * deduplicated across all connected providers.
 */
export async function getCanonicalData(
  supabase: SupabaseClient,
  userId: string,
  days: number,
  timeZone = DEFAULT_TIME_ZONE,
): Promise<AllPlatformData> {
  const since = new Date()
  since.setDate(since.getDate() - days)
  const sinceISO = since.toISOString()
  const sinceDate = localDate(since, timeZone)

  // Fetch activities and daily metrics in parallel
  const until = new Date()
  const [rawActivities, rawMetrics, coverage] = await Promise.all([
    readAllPages((start,end) => supabase
      .from('canonical_activities')
      .select('*')
      .eq('user_id', userId)
      .gte('start_time', sinceISO)
      .lte('start_time', until.toISOString())
      .order('start_time', { ascending: false }).order('id',{ ascending:false }).range(start,end), 'canonical activities'),
    readAllPages((start,end) => supabase
      .from('canonical_daily_metrics')
      .select('*')
      .eq('user_id', userId)
      .gte('date', sinceDate)
      .lte('date', localDate(until, timeZone))
      .order('date', { ascending: true }).range(start,end), 'canonical metrics'),
    // Garmin pull windows describe upload time, not complete activity calendar days.
    readAllPages((start,end) => supabase.from('fitness_sync_coverage').select('date').eq('user_id', userId).neq('provider','garmin').gte('date', sinceDate)
      .lte('date',localDate(until,timeZone)).order('date', { ascending: true }).order('provider',{ ascending:true }).range(start,end), 'sync coverage'),
  ])

  // Transform canonical_activities → Activity[]
  const activities: Activity[] = rawActivities.map(row => {
    const distanceMiles = row.distance_meters ? row.distance_meters * 0.000621371 : 0
    const durationMinutes = row.duration_seconds / 60

    return {
      id: row.id,
      date: new Date(row.start_time),
      type: row.activity_type as Activity['type'],
      name: row.name || `${row.activity_type} activity`,
      distance_miles: distanceMiles,
      duration_minutes: durationMinutes,
      avg_pace_per_mile: distanceMiles > 0 ? formatPace(durationMinutes, distanceMiles) : undefined,
      avg_hr: row.avg_hr || undefined,
      max_hr: row.max_hr || undefined,
      elevation_gain_ft: row.elevation_gain_meters ? row.elevation_gain_meters * 3.28084 : undefined,
      calories: row.active_calories ?? row.total_calories ?? undefined,
      avg_cadence: row.avg_cadence || undefined,
      perceived_exertion: row.perceived_exertion || undefined,
      aerobic_training_effect: row.aerobic_training_effect ?? undefined,
      anaerobic_training_effect: row.anaerobic_training_effect ?? undefined,
      device_name: row.device_name || undefined,
    }
  })

  // Transform canonical_daily_metrics → SleepData[], HeartRateData[], DailySummary[], VO2MaxData[]
  const sleep: SleepData[] = []
  const heartRate: HeartRateData[] = []
  const dailySummaries: DailySummary[] = []
  const vo2max: VO2MaxData[] = []

  for (const row of rawMetrics) {
    // Sleep data (only include if we have sleep data)
    if (row.total_sleep_seconds != null) {
      sleep.push({
        date: row.date,
        total_sleep_hours: row.total_sleep_seconds / 3600,
        deep_sleep_hours: (row.deep_sleep_seconds || 0) / 3600,
        light_sleep_hours: (row.light_sleep_seconds || 0) / 3600,
        rem_sleep_hours: (row.rem_sleep_seconds || 0) / 3600,
        awake_hours: (row.awake_seconds || 0) / 3600,
        sleep_score: row.sleep_score ?? undefined,
      })
    }

    if (row.resting_hr || row.avg_hr || row.max_hr) {
      heartRate.push({
        date: row.date,
        resting_hr: row.resting_hr || undefined,
        resting_hr_estimated: row.field_provenance?.resting_hr?.estimated === true || row.field_provenance?.resting_hr?.provider === 'legacy',
        max_hr: row.max_hr || undefined,
        avg_hr: row.avg_hr || undefined,
      })
    }

    // Daily summary
    if (['steps','active_calories','total_calories','active_minutes','vigorous_minutes','sedentary_minutes','stress_level','body_battery_high','body_battery_low','body_battery_charged','body_battery_drained','total_distance_meters'].some(field => row[field] != null)) {
      dailySummaries.push({
        date: row.date,
        steps: row.steps ?? undefined,
        total_distance_miles: row.total_distance_meters != null ? row.total_distance_meters * 0.000621371 : undefined,
        active_calories: row.active_calories ?? undefined,
        total_calories: row.total_calories ?? undefined,
        sedentary_minutes: row.sedentary_minutes ?? undefined,
        active_minutes: row.active_minutes ?? undefined,
        vigorous_minutes: row.vigorous_minutes ?? undefined,
        stress_level: row.stress_level ?? undefined,
        body_battery_high: row.body_battery_high ?? undefined,
        body_battery_low: row.body_battery_low ?? undefined,
        body_battery_charged: row.body_battery_charged ?? undefined,
        body_battery_drained: row.body_battery_drained ?? undefined,
      })
    }

    // VO2 max
    if (row.vo2max) {
      vo2max.push({
        date: row.date,
        vo2max: row.vo2max,
        fitness_level: row.fitness_level || undefined,
      })
    }
  }

  // Determine primary device from most common device_name
  const deviceCounts: Record<string, number> = {}
  for (const a of rawActivities) {
    if (a.device_name) {
      deviceCounts[a.device_name] = (deviceCounts[a.device_name] || 0) + 1
    }
  }
  let primaryDeviceName: string | undefined
  let maxCount = 0
  for (const name of Object.keys(deviceCounts)) {
    if (deviceCounts[name] > maxCount) {
      maxCount = deviceCounts[name]
      primaryDeviceName = name
    }
  }

  return {
    activities,
    sleep,
    heartRate,
    dailySummaries,
    vo2max,
    primaryDeviceName,
    coverage: { completeDates: Array.from(new Set(coverage.map(row => row.date))), timeZone },
  }
}

/**
 * Check if canonical data exists for a user (i.e., has been backfilled).
 * Useful for gradual migration — fall back to direct provider calls if no canonical data.
 */
export async function hasCanonicalData(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  const results = await Promise.all(['canonical_activities','canonical_daily_metrics'].map(table =>
    supabase.from(table).select('id').eq('user_id', userId).limit(1)))
  for (const result of results) if (result.error) throw new Error(`Failed to check canonical data: ${result.error.message}`)
  return results.some(result => (result.data?.length || 0) > 0)
}
