/**
 * Strava Adapter - Implements FitnessPlatform interface for Strava
 *
 * Note: Strava only provides activity data through its API.
 * Sleep, heart rate (outside activities), and daily summaries are not available.
 * We extract what we can from activities (HR during runs, etc.)
 */

import {
  FitnessPlatform,
  PlatformName,
  StravaTokens as InterfaceStravaTokens,
  PlatformTokens,
  ConnectResult,
  RefreshResult,
  Activity,
  SleepData,
  HeartRateData,
  DailySummary,
  AllPlatformData,
  normalizeActivityType,
  metersToMiles,
  secondsToMinutes,
  formatPace,
} from '../interface'
import {
  StravaTokens,
  StravaActivity,
  exchangeCodeForTokens,
  refreshAccessToken,
  StravaClient,
  getStravaAuthUrl,
} from './client'
import { DEFAULT_TIME_ZONE, localDate } from '@/lib/dates'

export class StravaAdapter implements FitnessPlatform {
  readonly name: PlatformName = 'strava'

  constructor(private timeZone = DEFAULT_TIME_ZONE, private signal?: AbortSignal) {}

  /**
   * Get the OAuth authorization URL
   */
  getAuthUrl(state?: string): string {
    return getStravaAuthUrl(state)
  }

  /**
   * Connect to Strava using OAuth code
   */
  async connect(credentials: Record<string, string>): Promise<ConnectResult> {
    const { code } = credentials

    if (!code) {
      return {
        success: false,
        error: 'OAuth code is required',
      }
    }

    try {
      const result = await exchangeCodeForTokens(code)
      return {
        success: true,
        tokens: result.tokens,
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to connect to Strava',
      }
    }
  }

  /**
   * Refresh Strava OAuth tokens
   */
  async refreshTokens(tokens: PlatformTokens): Promise<RefreshResult> {
    const stravaTokens = tokens as StravaTokens

    try {
      const newTokens = await refreshAccessToken(stravaTokens.refresh_token)
      return {
        success: true,
        tokens: newTokens,
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to refresh tokens',
      }
    }
  }

  /**
   * Check if tokens are valid
   */
  isTokenValid(tokens: PlatformTokens): boolean {
    const stravaTokens = tokens as StravaTokens

    if (!stravaTokens.expires_at) {
      return false
    }

    // Check if token expires within the next 5 minutes
    const now = Math.floor(Date.now() / 1000)
    return stravaTokens.expires_at > (now + 300)
  }

  /**
   * Convert Strava activity to normalized Activity
   */
  private normalizeActivity(raw: StravaActivity): Activity {
    const date = new Date(raw.start_date)
    if (!Number.isSafeInteger(raw.id) || raw.id <= 0 || !Number.isFinite(date.getTime())
      || !Number.isFinite(raw.distance) || raw.distance < 0 || !Number.isFinite(raw.moving_time) || raw.moving_time < 0) {
      throw new Error('Invalid Strava activity identity, date, distance or duration')
    }
    for (const value of [raw.total_elevation_gain,raw.calories,raw.average_cadence,raw.average_heartrate,raw.max_heartrate]) {
      if (value != null && (!Number.isFinite(value) || value < 0)) throw new Error('Invalid Strava activity measurement')
    }
    const distanceMiles = metersToMiles(raw.distance)
    const durationMinutes = secondsToMinutes(raw.moving_time)
    const type = normalizeActivityType(raw.type)

    return {
      id: raw.id.toString(),
      date,
      type,
      name: raw.name || 'Activity',
      distance_miles: distanceMiles,
      duration_minutes: durationMinutes,
      avg_pace_per_mile: formatPace(durationMinutes, distanceMiles),
      avg_hr: raw.average_heartrate || undefined,
      max_hr: raw.max_heartrate || undefined,
      elevation_gain_ft: raw.total_elevation_gain != null
        ? raw.total_elevation_gain * 3.28084
        : undefined,
      calories: raw.calories,
      avg_cadence: raw.average_cadence != null ? raw.average_cadence * (type === 'run' ? 2 : 1) : undefined,
    }
  }

  /**
   * Fetch activities
   */
  async getActivities(tokens: PlatformTokens, days: number, snapshotAt = new Date()): Promise<Activity[]> {
    const stravaTokens = tokens as StravaTokens

    if (!this.isTokenValid(stravaTokens)) throw new Error('Strava tokens must be refreshed and persisted before reading activities')
    const rawActivities = await new StravaClient(stravaTokens.access_token,this.signal).fetchActivitiesForDays(days,snapshotAt)
    return rawActivities.map((raw) => this.normalizeActivity(raw))
  }

  /**
   * Strava doesn't provide sleep data
   */
  async getSleepData(tokens: PlatformTokens, days: number): Promise<SleepData[]> {
    // Strava doesn't have sleep data
    return []
  }

  /**
   * Extract heart rate data from activities
   *
   * Since Strava only records HR during activities, we do NOT report resting_hr.
   * Strava activity HR is fundamentally different from resting HR and using it
   * as a proxy leads to incorrect recovery assessments and training adjustments.
   */
  async getHeartRateData(tokens: PlatformTokens, days: number): Promise<HeartRateData[]> {
    const activities = await this.getActivities(tokens, days)
    return this.heartRateFromActivities(activities)
  }

  private heartRateFromActivities(activities: Activity[]): HeartRateData[] {

    // Group activities by date and extract HR
    const hrByDate = new Map<string, { avgHr: number[]; maxHr: number[] }>()

    for (const activity of activities) {
      if (activity.avg_hr || activity.max_hr) {
        const dateStr = localDate(activity.date,this.timeZone)
        const existing = hrByDate.get(dateStr) || { avgHr: [], maxHr: [] }

        if (activity.avg_hr) existing.avgHr.push(activity.avg_hr)
        if (activity.max_hr) existing.maxHr.push(activity.max_hr)

        hrByDate.set(dateStr, existing)
      }
    }

    const result: HeartRateData[] = []
    hrByDate.forEach((data, date) => {
      if (data.avgHr.length > 0 || data.maxHr.length > 0) {
        result.push({
          date,
          max_hr: data.maxHr.length > 0 ? Math.max(...data.maxHr) : undefined,
          avg_hr: data.avgHr.length > 0 ? Math.round(data.avgHr.reduce((a, b) => a + b, 0) / data.avgHr.length) : undefined,
        })
      }
    })

    return result
  }

  /**
   * Strava doesn't provide daily summaries like Garmin
   * We aggregate from activities instead
   */
  async getDailySummary(tokens: PlatformTokens, days: number): Promise<DailySummary[]> {
    const activities = await this.getActivities(tokens, days)
    return this.summariesFromActivities(activities)
  }

  private summariesFromActivities(activities: Activity[]): DailySummary[] {

    // Group activities by date
    const summaryByDate = new Map<string, DailySummary>()

    // Aggregate activity data by date
    for (const activity of activities) {
      const dateStr = localDate(activity.date,this.timeZone)
      const existing = summaryByDate.get(dateStr)

      if (existing) {
        existing.total_distance_miles = (existing.total_distance_miles || 0) + activity.distance_miles
        existing.active_calories = existing.active_calories != null && activity.calories != null
          ? existing.active_calories + activity.calories : undefined
        existing.active_minutes = (existing.active_minutes || 0) + activity.duration_minutes
      } else {
        summaryByDate.set(dateStr,{ date:dateStr,total_distance_miles:activity.distance_miles,active_minutes:activity.duration_minutes,active_calories:activity.calories })
      }
    }

    return Array.from(summaryByDate.values())
  }

  /**
   * Fetch all available data
   */
  async getAllData(tokens: PlatformTokens, days: number, snapshotAt = new Date()): Promise<AllPlatformData> {
    const activities = await this.getActivities(tokens, days,snapshotAt)
    const heartRate = this.heartRateFromActivities(activities)
    const dailySummaries = this.summariesFromActivities(activities)

    return {
      activities,
      sleep: [], // Strava doesn't provide sleep data
      heartRate,
      dailySummaries,
      // Strava doesn't provide VO2 max through API for free accounts
    }
  }
}

// Singleton instance
export const stravaAdapter = new StravaAdapter()
