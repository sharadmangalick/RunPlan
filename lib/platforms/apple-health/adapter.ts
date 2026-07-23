/**
 * Apple Health Platform Adapter
 *
 * Unlike Garmin/Strava which use OAuth + pull APIs, Apple Health data
 * is pushed from the iOS app via the mobile API endpoints. This adapter
 * reads from the stored data in Supabase tables:
 *   - apple_health_workouts
 *   - apple_health_daily_metrics
 *
 * Authentication is handled by the mobile auth layer (JWT tokens), so
 * the connect/refreshTokens/isTokenValid methods are no-ops.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  FitnessPlatform,
  PlatformName,
  PlatformTokens,
  ConnectResult,
  RefreshResult,
  Activity,
  SleepData,
  HeartRateData,
  DailySummary,
  AllPlatformData,
} from '../interface'
import { formatPace } from '../interface'

// Apple Health tokens are just the user ID — no OAuth needed
export interface AppleHealthTokens {
  user_id: string
}

/**
 * Apple Health adapter — reads from DB (data pushed from iOS app).
 */
export class AppleHealthAdapter implements FitnessPlatform {
  readonly name: PlatformName = 'apple_health'
  private supabase: SupabaseClient

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase
  }

  // Apple Health doesn't use OAuth — auth is via mobile JWT
  async connect(): Promise<ConnectResult> {
    return { success: true }
  }

  async refreshTokens(): Promise<RefreshResult> {
    return { success: true }
  }

  isTokenValid(): boolean {
    return true
  }

  async getActivities(tokens: PlatformTokens, days: number): Promise<Activity[]> {
    const userId = (tokens as AppleHealthTokens).user_id
    const since = new Date()
    since.setDate(since.getDate() - days)

    const { data: workouts } = await this.supabase
      .from('apple_health_workouts')
      .select('*')
      .eq('user_id', userId)
      .gte('start_time', since.toISOString())
      .order('start_time', { ascending: false })

    if (!workouts || workouts.length === 0) return []

    const METERS_TO_MILES = 0.000621371
    const sportTypeMap: Record<string, Activity['type']> = {
      running: 'run',
      walking: 'walk',
      cycling: 'bike',
      swimming: 'swim',
      hiking: 'hike',
      strength: 'strength',
    }

    return workouts.map((w: any) => {
      const distanceMiles = (w.distance_meters || 0) * METERS_TO_MILES
      const durationMinutes = (w.duration_seconds || 0) / 60

      return {
        id: w.source_activity_id,
        date: new Date(w.start_time),
        type: sportTypeMap[w.sport_type] || 'other',
        name: w.workout_title || 'Workout',
        distance_miles: distanceMiles,
        duration_minutes: durationMinutes,
        avg_pace_per_mile: distanceMiles > 0 ? formatPace(durationMinutes, distanceMiles) : undefined,
        avg_hr: w.avg_hr || undefined,
        max_hr: w.max_hr || undefined,
        elevation_gain_ft: w.elevation_gain_meters ? w.elevation_gain_meters * 3.28084 : undefined,
        calories: w.active_energy_kcal || undefined,
      }
    })
  }

  async getSleepData(tokens: PlatformTokens, days: number): Promise<SleepData[]> {
    const userId = (tokens as AppleHealthTokens).user_id
    const since = new Date()
    since.setDate(since.getDate() - days)
    const sinceDate = since.toISOString().split('T')[0]

    const { data: metrics } = await this.supabase
      .from('apple_health_daily_metrics')
      .select('date, sleep_duration_seconds')
      .eq('user_id', userId)
      .gte('date', sinceDate)
      .not('sleep_duration_seconds', 'is', null)
      .order('date', { ascending: false })

    if (!metrics) return []

    return metrics
      .filter((m: any) => m.sleep_duration_seconds)
      .map((m: any) => ({
        date: m.date,
        total_sleep_hours: m.sleep_duration_seconds / 3600,
        // Apple Health doesn't break down sleep stages via our current endpoint
        deep_sleep_hours: 0,
        light_sleep_hours: 0,
        rem_sleep_hours: 0,
        awake_hours: 0,
      }))
  }

  async getHeartRateData(tokens: PlatformTokens, days: number): Promise<HeartRateData[]> {
    const userId = (tokens as AppleHealthTokens).user_id
    const since = new Date()
    since.setDate(since.getDate() - days)
    const sinceDate = since.toISOString().split('T')[0]

    const { data: metrics } = await this.supabase
      .from('apple_health_daily_metrics')
      .select('date, resting_hr')
      .eq('user_id', userId)
      .gte('date', sinceDate)
      .not('resting_hr', 'is', null)
      .order('date', { ascending: false })

    if (!metrics) return []

    return metrics
      .filter((m: any) => m.resting_hr)
      .map((m: any) => ({
        date: m.date,
        resting_hr: m.resting_hr,
      }))
  }

  async getDailySummary(tokens: PlatformTokens, days: number): Promise<DailySummary[]> {
    const userId = (tokens as AppleHealthTokens).user_id
    const since = new Date()
    since.setDate(since.getDate() - days)
    const sinceDate = since.toISOString().split('T')[0]

    const { data: metrics } = await this.supabase
      .from('apple_health_daily_metrics')
      .select('date, steps, active_energy_kcal')
      .eq('user_id', userId)
      .gte('date', sinceDate)
      .order('date', { ascending: false })

    if (!metrics) return []

    return metrics.map((m: any) => ({
      date: m.date,
      steps: m.steps || 0,
      active_calories: m.active_energy_kcal || undefined,
    }))
  }

  async getAllData(tokens: PlatformTokens, days: number): Promise<AllPlatformData> {
    const [activities, sleep, heartRate, dailySummaries] = await Promise.all([
      this.getActivities(tokens, days),
      this.getSleepData(tokens, days),
      this.getHeartRateData(tokens, days),
      this.getDailySummary(tokens, days),
    ])

    return {
      activities,
      sleep,
      heartRate,
      dailySummaries,
    }
  }
}
