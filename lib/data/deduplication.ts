/**
 * Deduplication Engine
 *
 * Detects when the same real-world activity is reported by multiple providers
 * (e.g., a run tracked by both Garmin watch and Apple Health via iPhone).
 *
 * Strategy:
 * 1. Match by user + activity type + start time within a window
 * 2. Confirm match with distance similarity (within tolerance)
 * 3. When matched, merge fields using a richness hierarchy
 */

export type ProviderName = 'garmin' | 'strava' | 'apple_health'

export interface ActivityCandidate {
  provider: ProviderName
  source_activity_id: string
  activity_type: string
  start_time: Date
  duration_seconds: number
  distance_meters: number | null
  avg_hr: number | null
  max_hr: number | null
  elevation_gain_meters: number | null
  avg_pace_seconds_per_km: number | null
  active_calories: number | null
  total_calories: number | null
  avg_cadence: number | null
  perceived_exertion: number | null
  aerobic_training_effect: number | null
  anaerobic_training_effect: number | null
  device_name: string | null
  name: string | null
}

export interface DedupMatch {
  /** The existing canonical activity ID this candidate matches */
  canonical_id: string
  /** Confidence score 0-1 */
  confidence: number
  /** Reason for match */
  reason: string
}

// Configuration
const TIME_WINDOW_MINUTES = 5
const DISTANCE_TOLERANCE_PCT = 0.15  // 15% tolerance
const DURATION_TOLERANCE_PCT = 0.20  // 20% tolerance

/**
 * Provider richness hierarchy — when merging duplicate activities,
 * prefer data from providers higher in this list for each field category.
 *
 * Garmin: best for HR, training effect, body battery, stress
 * Strava: best for elevation, segments, route data
 * Apple Health: best for HRV, sleep stages, HealthKit-integrated calories
 */
const PROVIDER_PRIORITY: Record<string, ProviderName[]> = {
  hr: ['garmin', 'apple_health', 'strava'],
  training_effect: ['garmin', 'strava', 'apple_health'],
  elevation: ['strava', 'garmin', 'apple_health'],
  calories: ['garmin', 'apple_health', 'strava'],
  pace: ['garmin', 'strava', 'apple_health'],
  cadence: ['garmin', 'strava', 'apple_health'],
  distance: ['garmin', 'strava', 'apple_health'],
  device: ['garmin', 'apple_health', 'strava'],
}

/**
 * Check if two activities are likely the same real-world event.
 */
export function isLikelyDuplicate(
  a: ActivityCandidate,
  b: ActivityCandidate
): { match: boolean; confidence: number; reason: string } {
  // Must be same activity type
  if (a.activity_type !== b.activity_type) {
    return { match: false, confidence: 0, reason: 'different activity type' }
  }

  // Check time proximity
  const timeDiffMs = Math.abs(a.start_time.getTime() - b.start_time.getTime())
  const timeDiffMinutes = timeDiffMs / (1000 * 60)

  if (timeDiffMinutes > TIME_WINDOW_MINUTES) {
    return { match: false, confidence: 0, reason: 'start times too far apart' }
  }

  let confidence = 0.5  // Base confidence from time match

  // Check distance similarity (if both have distance)
  if (a.distance_meters != null && b.distance_meters != null && a.distance_meters + b.distance_meters > 0) {
    const distanceDiff = Math.abs(a.distance_meters - b.distance_meters)
    const avgDistance = (a.distance_meters + b.distance_meters) / 2
    const distancePct = distanceDiff / avgDistance

    if (distancePct > DISTANCE_TOLERANCE_PCT) {
      return { match: false, confidence: 0, reason: 'distance too different' }
    }
    // Closer distance = higher confidence
    confidence += 0.3 * (1 - distancePct / DISTANCE_TOLERANCE_PCT)
  }

  // Check duration similarity
  const durationDiff = Math.abs(a.duration_seconds - b.duration_seconds)
  const avgDuration = (a.duration_seconds + b.duration_seconds) / 2
  if (avgDuration > 0) {
    const durationPct = durationDiff / avgDuration
    if (durationPct > DURATION_TOLERANCE_PCT) {
      return { match: false, confidence: 0, reason: 'duration too different' }
    }
    if (durationPct <= DURATION_TOLERANCE_PCT) {
      confidence += 0.2 * (1 - durationPct / DURATION_TOLERANCE_PCT)
    }
  }

  return {
    match: confidence >= 0.5,
    confidence: Math.min(confidence, 1.0),
    reason: `time diff ${timeDiffMinutes.toFixed(1)}min, same type`,
  }
}

/**
 * Merge two activity records, picking the richest data for each field.
 * Returns the merged record with the "winning" provider noted.
 */
export function mergeActivities(
  existing: ActivityCandidate,
  incoming: ActivityCandidate
): { merged: ActivityCandidate; primary_provider: ProviderName } {
  function pickBest<T>(
    field: string,
    existingVal: T | null,
    incomingVal: T | null
  ): T | null {
    if (existingVal == null && incomingVal == null) return null
    if (existingVal == null) return incomingVal
    if (incomingVal == null) return existingVal

    // Both have values — use provider priority
    const category = getFieldCategory(field)
    const priority = PROVIDER_PRIORITY[category] || ['garmin', 'strava', 'apple_health']
    const existingRank = priority.indexOf(existing.provider)
    const incomingRank = priority.indexOf(incoming.provider)

    return incomingRank < existingRank ? incomingVal : existingVal
  }

  const merged: ActivityCandidate = {
    // Identity — keep from higher priority provider
    provider: existing.provider,
    source_activity_id: existing.source_activity_id,
    activity_type: existing.activity_type,
    // Use earlier start time
    start_time: existing.start_time < incoming.start_time ? existing.start_time : incoming.start_time,
    // Prefer longer duration (more complete recording)
    duration_seconds: Math.max(existing.duration_seconds, incoming.duration_seconds),
    // Field-by-field merge
    distance_meters: pickBest('distance', existing.distance_meters, incoming.distance_meters),
    avg_hr: pickBest('hr', existing.avg_hr, incoming.avg_hr),
    max_hr: pickBest('hr', existing.max_hr, incoming.max_hr),
    elevation_gain_meters: pickBest('elevation', existing.elevation_gain_meters, incoming.elevation_gain_meters),
    avg_pace_seconds_per_km: pickBest('pace', existing.avg_pace_seconds_per_km, incoming.avg_pace_seconds_per_km),
    active_calories: pickBest('calories', existing.active_calories, incoming.active_calories),
    total_calories: pickBest('calories', existing.total_calories, incoming.total_calories),
    avg_cadence: pickBest('cadence', existing.avg_cadence, incoming.avg_cadence),
    perceived_exertion: pickBest('training_effect', existing.perceived_exertion, incoming.perceived_exertion),
    aerobic_training_effect: pickBest('training_effect', existing.aerobic_training_effect, incoming.aerobic_training_effect),
    anaerobic_training_effect: pickBest('training_effect', existing.anaerobic_training_effect, incoming.anaerobic_training_effect),
    device_name: pickBest('device', existing.device_name, incoming.device_name),
    name: existing.name || incoming.name,
  }

  // Determine primary provider (the one contributing most fields)
  const primary_provider = determinePrimaryProvider(existing, incoming)
  merged.provider = primary_provider

  return { merged, primary_provider }
}

/**
 * Determine which provider contributed the most valuable data.
 */
function determinePrimaryProvider(a: ActivityCandidate, b: ActivityCandidate): ProviderName {
  // Count non-null fields for each
  const countFields = (c: ActivityCandidate): number => {
    let count = 0
    if (c.distance_meters) count++
    if (c.avg_hr) count++
    if (c.max_hr) count++
    if (c.elevation_gain_meters) count++
    if (c.avg_pace_seconds_per_km) count++
    if (c.active_calories) count++
    if (c.avg_cadence) count++
    if (c.perceived_exertion) count++
    if (c.aerobic_training_effect) count++
    if (c.anaerobic_training_effect) count++
    if (c.device_name) count++
    return count
  }

  const aCount = countFields(a)
  const bCount = countFields(b)

  if (bCount > aCount) return b.provider
  if (aCount > bCount) return a.provider

  // Tie-break: prefer Garmin > Strava > Apple Health
  const tierOrder: ProviderName[] = ['garmin', 'strava', 'apple_health']
  return tierOrder.indexOf(a.provider) <= tierOrder.indexOf(b.provider) ? a.provider : b.provider
}

function getFieldCategory(field: string): string {
  if (field.includes('hr') || field === 'avg_hr' || field === 'max_hr') return 'hr'
  if (field.includes('training_effect') || field === 'perceived_exertion') return 'training_effect'
  if (field.includes('elevation')) return 'elevation'
  if (field.includes('calori')) return 'calories'
  if (field.includes('pace')) return 'pace'
  if (field.includes('cadence')) return 'cadence'
  if (field.includes('distance')) return 'distance'
  if (field.includes('device')) return 'device'
  return 'distance'  // default
}

/**
 * Merge daily metrics from multiple providers for the same date.
 * Uses "prefer non-null, then priority" strategy.
 */
export interface DailyMetricsCandidate {
  provider: ProviderName
  date: string  // YYYY-MM-DD
  steps: number | null
  total_distance_meters: number | null
  active_minutes: number | null
  vigorous_minutes: number | null
  sedentary_minutes: number | null
  active_calories: number | null
  total_calories: number | null
  resting_hr: number | null
  resting_hr_estimated?: boolean
  avg_hr: number | null
  max_hr: number | null
  hrv: number | null
  total_sleep_seconds: number | null
  deep_sleep_seconds: number | null
  light_sleep_seconds: number | null
  rem_sleep_seconds: number | null
  awake_seconds: number | null
  sleep_score: number | null
  stress_level: number | null
  body_battery_high: number | null
  body_battery_low: number | null
  body_battery_charged: number | null
  body_battery_drained: number | null
  vo2max: number | null
  fitness_level: string | null
}

const DAILY_METRIC_PRIORITIES: Record<string, ProviderName[]> = {
  steps: ['garmin', 'apple_health', 'strava'],
  hr: ['garmin', 'apple_health', 'strava'],
  hrv: ['apple_health', 'garmin', 'strava'],
  sleep: ['garmin', 'apple_health', 'strava'],
  stress: ['garmin', 'apple_health', 'strava'],
  body_battery: ['garmin', 'apple_health', 'strava'],
  vo2max: ['garmin', 'apple_health', 'strava'],
  calories: ['garmin', 'apple_health', 'strava'],
  movement: ['garmin', 'apple_health', 'strava'],
}

/**
 * Merge daily metrics from multiple providers for the same user + date.
 */
export function mergeDailyMetrics(entries: DailyMetricsCandidate[]): DailyMetricsCandidate {
  if (entries.length === 0) throw new Error('Cannot merge empty entries')
  if (entries.length === 1) return entries[0]

  function pickByPriority<T>(
    category: string,
    getter: (e: DailyMetricsCandidate) => T | null
  ): T | null {
    const priority = DAILY_METRIC_PRIORITIES[category] || ['garmin', 'apple_health', 'strava']
    // Sort entries by provider priority for this category
    const sorted = [...entries].sort((a, b) => {
      const aIdx = priority.indexOf(a.provider)
      const bIdx = priority.indexOf(b.provider)
      return aIdx - bIdx
    })
    // Return first non-null value
    for (const entry of sorted) {
      const val = getter(entry)
      if (val != null) return val
    }
    return null
  }

  return {
    provider: entries[0].provider,  // Will be overwritten by sources array in store
    date: entries[0].date,
    steps: pickByPriority('steps', e => e.steps),
    total_distance_meters: pickByPriority('movement', e => e.total_distance_meters),
    active_minutes: pickByPriority('movement', e => e.active_minutes),
    vigorous_minutes: pickByPriority('movement', e => e.vigorous_minutes),
    sedentary_minutes: pickByPriority('movement', e => e.sedentary_minutes),
    active_calories: pickByPriority('calories', e => e.active_calories),
    total_calories: pickByPriority('calories', e => e.total_calories),
    resting_hr: pickByPriority('hr', e => e.resting_hr),
    avg_hr: pickByPriority('hr', e => e.avg_hr),
    max_hr: pickByPriority('hr', e => e.max_hr),
    hrv: pickByPriority('hrv', e => e.hrv),
    total_sleep_seconds: pickByPriority('sleep', e => e.total_sleep_seconds),
    deep_sleep_seconds: pickByPriority('sleep', e => e.deep_sleep_seconds),
    light_sleep_seconds: pickByPriority('sleep', e => e.light_sleep_seconds),
    rem_sleep_seconds: pickByPriority('sleep', e => e.rem_sleep_seconds),
    awake_seconds: pickByPriority('sleep', e => e.awake_seconds),
    sleep_score: pickByPriority('sleep', e => e.sleep_score),
    stress_level: pickByPriority('stress', e => e.stress_level),
    body_battery_high: pickByPriority('body_battery', e => e.body_battery_high),
    body_battery_low: pickByPriority('body_battery', e => e.body_battery_low),
    body_battery_charged: pickByPriority('body_battery', e => e.body_battery_charged),
    body_battery_drained: pickByPriority('body_battery', e => e.body_battery_drained),
    vo2max: pickByPriority('vo2max', e => e.vo2max),
    fitness_level: pickByPriority('vo2max', e => e.fitness_level),
  }
}
