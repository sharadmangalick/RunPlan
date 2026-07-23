/**
 * Tests for the deduplication engine
 */

import { describe, it, expect } from 'vitest'
import {
  isLikelyDuplicate,
  mergeActivities,
  mergeDailyMetrics,
  type ActivityCandidate,
  type DailyMetricsCandidate,
} from '../deduplication'

describe('isLikelyDuplicate', () => {
  const baseActivity: ActivityCandidate = {
    provider: 'garmin',
    source_activity_id: 'garmin-123',
    activity_type: 'run',
    start_time: new Date('2026-07-20T07:00:00Z'),
    duration_seconds: 1800,
    distance_meters: 5000,
    avg_hr: 150,
    max_hr: 175,
    elevation_gain_meters: 50,
    avg_pace_seconds_per_km: 360,
    active_calories: 350,
    total_calories: null,
    avg_cadence: 170,
    perceived_exertion: null,
    aerobic_training_effect: 3.5,
    anaerobic_training_effect: 1.2,
    device_name: 'Forerunner 265',
    name: 'Morning Run',
  }

  it('matches activities with same type and close start time', () => {
    const appleVersion: ActivityCandidate = {
      ...baseActivity,
      provider: 'apple_health',
      source_activity_id: 'apple-456',
      start_time: new Date('2026-07-20T07:01:30Z'),
      distance_meters: 4950,
    }

    const result = isLikelyDuplicate(baseActivity, appleVersion)
    expect(result.match).toBe(true)
    expect(result.confidence).toBeGreaterThan(0.7)
  })

  it('rejects activities with different types', () => {
    const bikeActivity: ActivityCandidate = {
      ...baseActivity,
      activity_type: 'bike',
    }

    const result = isLikelyDuplicate(baseActivity, bikeActivity)
    expect(result.match).toBe(false)
  })

  it('rejects activities with start times too far apart', () => {
    const laterActivity: ActivityCandidate = {
      ...baseActivity,
      start_time: new Date('2026-07-20T07:10:00Z'),
    }

    const result = isLikelyDuplicate(baseActivity, laterActivity)
    expect(result.match).toBe(false)
  })

  it('rejects activities with very different distances', () => {
    const longerRun: ActivityCandidate = {
      ...baseActivity,
      provider: 'strava',
      start_time: new Date('2026-07-20T07:01:00Z'),
      distance_meters: 10000,
    }

    const result = isLikelyDuplicate(baseActivity, longerRun)
    expect(result.match).toBe(false)
  })

  it('matches when distance is within tolerance', () => {
    const slightlyDifferent: ActivityCandidate = {
      ...baseActivity,
      provider: 'apple_health',
      source_activity_id: 'apple-789',
      start_time: new Date('2026-07-20T07:00:30Z'),
      distance_meters: 5500,
    }

    const result = isLikelyDuplicate(baseActivity, slightlyDifferent)
    expect(result.match).toBe(true)
  })
})

describe('mergeActivities', () => {
  it('picks richer data from the better provider per field', () => {
    const garminActivity: ActivityCandidate = {
      provider: 'garmin',
      source_activity_id: 'garmin-123',
      activity_type: 'run',
      start_time: new Date('2026-07-20T07:00:00Z'),
      duration_seconds: 1800,
      distance_meters: 5000,
      avg_hr: 150,
      max_hr: 175,
      elevation_gain_meters: null,
      avg_pace_seconds_per_km: 360,
      active_calories: 350,
      total_calories: null,
      avg_cadence: 170,
      perceived_exertion: null,
      aerobic_training_effect: 3.5,
      anaerobic_training_effect: 1.2,
      device_name: 'Forerunner 265',
      name: 'Morning Run',
    }

    const stravaActivity: ActivityCandidate = {
      provider: 'strava',
      source_activity_id: 'strava-456',
      activity_type: 'run',
      start_time: new Date('2026-07-20T07:00:30Z'),
      duration_seconds: 1790,
      distance_meters: 5010,
      avg_hr: 148,
      max_hr: null,
      elevation_gain_meters: 65,
      avg_pace_seconds_per_km: 358,
      active_calories: 340,
      total_calories: null,
      avg_cadence: null,
      perceived_exertion: null,
      aerobic_training_effect: null,
      anaerobic_training_effect: null,
      device_name: null,
      name: 'Morning Run',
    }

    const { merged, primary_provider } = mergeActivities(garminActivity, stravaActivity)

    expect(merged.avg_hr).toBe(150)
    expect(merged.max_hr).toBe(175)
    expect(merged.elevation_gain_meters).toBe(65)
    expect(merged.aerobic_training_effect).toBe(3.5)
    expect(primary_provider).toBe('garmin')
  })
})

describe('mergeDailyMetrics', () => {
  it('merges metrics from multiple providers preferring priority order', () => {
    const garminMetrics: DailyMetricsCandidate = {
      provider: 'garmin',
      date: '2026-07-20',
      steps: 8500,
      total_distance_meters: null,
      active_minutes: 45,
      vigorous_minutes: 20,
      sedentary_minutes: null,
      active_calories: 500,
      total_calories: 2200,
      resting_hr: 55,
      avg_hr: null,
      max_hr: null,
      hrv: null,
      total_sleep_seconds: 28800,
      deep_sleep_seconds: 7200,
      light_sleep_seconds: 14400,
      rem_sleep_seconds: 5400,
      awake_seconds: 1800,
      sleep_score: 82,
      stress_level: 35,
      body_battery_high: 85,
      body_battery_low: 25,
      body_battery_charged: 60,
      body_battery_drained: 55,
      vo2max: null,
      fitness_level: null,
    }

    const appleMetrics: DailyMetricsCandidate = {
      provider: 'apple_health',
      date: '2026-07-20',
      steps: 8700,
      total_distance_meters: 6500,
      active_minutes: 50,
      vigorous_minutes: null,
      sedentary_minutes: null,
      active_calories: 480,
      total_calories: null,
      resting_hr: 54,
      avg_hr: 72,
      max_hr: 175,
      hrv: 45.5,
      total_sleep_seconds: 29000,
      deep_sleep_seconds: 7500,
      light_sleep_seconds: 14200,
      rem_sleep_seconds: 5500,
      awake_seconds: 1800,
      sleep_score: null,
      stress_level: null,
      body_battery_high: null,
      body_battery_low: null,
      body_battery_charged: null,
      body_battery_drained: null,
      vo2max: null,
      fitness_level: null,
    }

    const merged = mergeDailyMetrics([garminMetrics, appleMetrics])

    expect(merged.steps).toBe(8500)
    expect(merged.resting_hr).toBe(55)
    expect(merged.hrv).toBe(45.5)
    expect(merged.body_battery_high).toBe(85)
    expect(merged.stress_level).toBe(35)
  })

  it('returns single entry unchanged', () => {
    const single: DailyMetricsCandidate = {
      provider: 'garmin',
      date: '2026-07-20',
      steps: 5000,
      total_distance_meters: null,
      active_minutes: null,
      vigorous_minutes: null,
      sedentary_minutes: null,
      active_calories: null,
      total_calories: null,
      resting_hr: 60,
      avg_hr: null,
      max_hr: null,
      hrv: null,
      total_sleep_seconds: null,
      deep_sleep_seconds: null,
      light_sleep_seconds: null,
      rem_sleep_seconds: null,
      awake_seconds: null,
      sleep_score: null,
      stress_level: null,
      body_battery_high: null,
      body_battery_low: null,
      body_battery_charged: null,
      body_battery_drained: null,
      vo2max: null,
      fitness_level: null,
    }

    const merged = mergeDailyMetrics([single])
    expect(merged).toEqual(single)
  })
})
