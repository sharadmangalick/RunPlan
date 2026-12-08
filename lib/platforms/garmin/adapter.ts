/**
 * Garmin Adapter - Implements FitnessPlatform interface for Garmin Connect
 * Uses the official Garmin Health API via OAuth 2.0
 */

import {
  FitnessPlatform,
  PlatformName,
  GarminOAuthTokens,
  PlatformTokens,
  ConnectResult,
  RefreshResult,
  Activity,
  SleepData,
  HeartRateData,
  DailySummary,
  VO2MaxData,
  AllPlatformData,
  normalizeActivityType,
  metersToMiles,
  secondsToMinutes,
  formatPace,
} from '../interface'
import {
  GarminActivityRaw,
  GarminSleepRaw,
  GarminHeartRateRaw,
  GarminDailyStatsRaw,
  GarminVO2MaxRaw,
} from './client'
import {
  GarminOAuthClient,
  refreshAccessToken,
  type GarminUploadWindow,
} from './oauth-client'

export class GarminAdapter implements FitnessPlatform {
  readonly name: PlatformName = 'garmin'
  private oauthClient: GarminOAuthClient | null = null

  /**
   * Connect to Garmin via OAuth 2.0 code flow.
   * Note: Token exchange is handled by the callback route directly.
   * This method exists for interface compatibility.
   */
  async connect(_credentials: Record<string, string>): Promise<ConnectResult> {
    return {
      success: false,
      error: 'OAuth token exchange is handled in the callback route',
    }
  }

  /**
   * Refresh OAuth 2.0 tokens using the refresh token
   */
  async refreshTokens(tokens: PlatformTokens): Promise<RefreshResult> {
    const oauthTokens = tokens as GarminOAuthTokens
    try {
      const newTokens = await refreshAccessToken(oauthTokens.refresh_token)
      return { success: true, tokens: newTokens }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to refresh tokens',
      }
    }
  }

  /**
   * Refresh shortly before expiry without immediately re-refreshing one-hour tokens.
   */
  isTokenValid(tokens: PlatformTokens): boolean {
    const oauthTokens = tokens as GarminOAuthTokens
    if (!oauthTokens.expires_at) return false
    const fiveMinutesFromNow = Date.now() + 5 * 60 * 1000
    return oauthTokens.expires_at * 1000 > fiveMinutesFromNow
  }

  /**
   * Set up the OAuth client, refreshing the token if needed
   */
  private async ensureAuthenticated(tokens: PlatformTokens): Promise<void> {
    const oauthTokens = tokens as GarminOAuthTokens
    if (!this.isTokenValid(tokens)) {
      throw new Error('Garmin credentials expired; refresh through the persisted connection sync')
    } else {
      this.oauthClient = new GarminOAuthClient(oauthTokens.access_token)
    }
  }

  // ── Normalization helpers ────────────────────────────────────────────────

  private normalizeActivity(raw: GarminActivityRaw): Activity {
    const distanceMiles = metersToMiles(raw.distanceInMeters || 0)
    const durationMinutes = secondsToMinutes(raw.durationInSeconds || 0)

    return {
      id: raw.activityId.toString(),
      date: new Date(raw.startTimeInSeconds * 1000),
      type: normalizeActivityType(raw.activityType?.toLowerCase() || 'other'),
      name: raw.activityName || 'Activity',
      distance_miles: Math.round(distanceMiles * 100) / 100,
      duration_minutes: Math.round(durationMinutes * 10) / 10,
      avg_pace_per_mile: formatPace(durationMinutes, distanceMiles),
      avg_hr: raw.averageHeartRateInBeatsPerMinute,
      max_hr: raw.maxHeartRateInBeatsPerMinute,
      elevation_gain_ft: raw.elevationGain ? Math.round(raw.elevationGain * 3.28084) : undefined,
      calories: raw.activeKilocalories,
      avg_cadence: raw.averageRunningCadenceInStepsPerMinute,
      perceived_exertion: raw.perceivedExertion,
      aerobic_training_effect: raw.aerobicTrainingEffect,
      anaerobic_training_effect: raw.anaerobicTrainingEffect,
      device_name: raw.deviceName,
    }
  }

  private normalizeSleep(date: string, raw: GarminSleepRaw): SleepData | null {
    if (!raw.durationInSeconds) return null

    return {
      date,
      total_sleep_hours: (raw.durationInSeconds || 0) / 3600,
      deep_sleep_hours: (raw.deepSleepDurationInSeconds || 0) / 3600,
      light_sleep_hours: (raw.lightSleepDurationInSeconds || 0) / 3600,
      rem_sleep_hours: (raw.remSleepInSeconds || 0) / 3600,
      awake_hours: (raw.awakeDurationInSeconds || 0) / 3600,
      sleep_score: raw.sleepScores?.overall?.value,
    }
  }

  private normalizeHeartRate(date: string, raw: GarminHeartRateRaw): HeartRateData | null {
    const restingHr = raw.restingHeartRateInBeatsPerMinute ?? raw.restingHeartRate
    if (!restingHr) return null
    return {
      date,
      resting_hr: restingHr,
      resting_hr_estimated: false,
      max_hr: raw.maxHeartRate,
    }
  }

  private normalizeDailySummary(date: string, raw: GarminDailyStatsRaw): DailySummary {
    return {
      date,
      steps: raw.steps,
      total_distance_miles: raw.distanceInMeters
        ? metersToMiles(raw.distanceInMeters)
        : undefined,
      active_calories: raw.activeKilocalories,
      total_calories: raw.bmrKilocalories != null && raw.activeKilocalories != null
        ? raw.bmrKilocalories + raw.activeKilocalories
        : undefined,
      sedentary_minutes: undefined,
      active_minutes: raw.activeTimeInSeconds != null ? Math.round(raw.activeTimeInSeconds / 60) : undefined,
      vigorous_minutes: raw.vigorousIntensityDurationInSeconds != null
        ? Math.round(raw.vigorousIntensityDurationInSeconds / 60)
        : undefined,
      stress_level: raw.averageStressLevel,
      body_battery_high: raw.bodyBatteryHighestValue,
      body_battery_low: raw.bodyBatteryLowestValue,
      body_battery_charged: raw.bodyBatteryChargedValue,
      body_battery_drained: raw.bodyBatteryDrainedValue,
    }
  }

  private normalizeVO2Max(date: string, raw: GarminVO2MaxRaw): VO2MaxData | null {
    const vo2 =
      raw.generic?.vo2MaxValue ||
      raw.running?.vo2MaxValue ||
      raw.cycling?.vo2MaxValue ||
      raw.vo2MaxValue ||
      raw.vo2Max

    if (!vo2) return null

    let fitnessLevel = 'Needs Improvement'
    if (vo2 >= 55) fitnessLevel = 'Excellent'
    else if (vo2 >= 50) fitnessLevel = 'Very Good'
    else if (vo2 >= 45) fitnessLevel = 'Good'
    else if (vo2 >= 40) fitnessLevel = 'Fair'

    return { date, vo2max: vo2, fitness_level: fitnessLevel }
  }

  // ── Data fetching ────────────────────────────────────────────────────────

  async getDataset(tokens:GarminOAuthTokens,dataset:'activities' | 'sleep' | 'daily',window:GarminUploadWindow,signal:AbortSignal):Promise<AllPlatformData> {
    await this.ensureAuthenticated(tokens)
    const data:AllPlatformData = { activities:[],sleep:[],heartRate:[],dailySummaries:[] }
    if (dataset === 'activities') data.activities = (await this.oauthClient!.getActivities(1,window,signal)).map(raw => this.normalizeActivity(raw))
    else if (dataset === 'sleep') data.sleep = (await this.oauthClient!.getSleepData(1,window,signal)).map(({ date,data }) => this.normalizeSleep(date,data)).filter((item):item is SleepData => item !== null)
    else {
      const daily = await this.oauthClient!.getDailySummaries(1,window,signal)
      data.dailySummaries = daily.map(({ date,data }) => this.normalizeDailySummary(date,data))
      data.heartRate = daily.map(({ date,data }) => this.normalizeHeartRate(date,data)).filter((item):item is HeartRateData => item !== null)
    }
    return data
  }

  async getActivities(tokens: PlatformTokens, days: number): Promise<Activity[]> {
    await this.ensureAuthenticated(tokens)
    const raw = await this.oauthClient!.getActivities(days)
    return raw
      .filter(r => r.activityType?.toUpperCase() === 'RUNNING')
      .map((r) => this.normalizeActivity(r))
  }

  async getSleepData(tokens: PlatformTokens, days: number): Promise<SleepData[]> {
    await this.ensureAuthenticated(tokens)
    const raw = await this.oauthClient!.getSleepData(days)
    return raw
      .map(({ date, data }) => this.normalizeSleep(date, data))
      .filter((s): s is SleepData => s !== null)
  }

  async getHeartRateData(tokens: PlatformTokens, days: number): Promise<HeartRateData[]> {
    await this.ensureAuthenticated(tokens)
    const raw = await this.oauthClient!.getHeartRateData(days)
    return raw
      .map(({ date, data }) => this.normalizeHeartRate(date, data))
      .filter((hr): hr is HeartRateData => hr !== null)
  }

  async getDailySummary(tokens: PlatformTokens, days: number): Promise<DailySummary[]> {
    await this.ensureAuthenticated(tokens)
    const raw = await this.oauthClient!.getDailySummaries(days)
    return raw.map(({ date, data }) => this.normalizeDailySummary(date, data))
  }

  async getAllData(tokens: PlatformTokens, days: number): Promise<AllPlatformData> {
    await this.ensureAuthenticated(tokens)

    // Daily summaries include resting HR; Body Battery also arrives via webhooks.
    const [rawActivities, sleep, dailySummaries] = await Promise.all([
      this.oauthClient!.getActivities(days),
      this.oauthClient!.getSleepData(days),
      this.oauthClient!.getDailySummaries(days),
    ])

    const activities = rawActivities.map((r) => this.normalizeActivity(r))

    // Compute primary device name from most frequently seen device across activities
    const deviceCounts = new Map<string, number>()
    for (const act of rawActivities) {
      if (act.deviceName) {
        deviceCounts.set(act.deviceName, (deviceCounts.get(act.deviceName) || 0) + 1)
      }
    }
    let primaryDeviceName: string | undefined
    if (deviceCounts.size > 0) {
      const mostFrequent = Array.from(deviceCounts.entries()).sort((a, b) => b[1] - a[1])[0][0]
      primaryDeviceName = mostFrequent.toLowerCase().startsWith('garmin')
        ? mostFrequent
        : `Garmin ${mostFrequent}`
    }

    return {
      activities,
      sleep: sleep
        .map(({ date, data }) => this.normalizeSleep(date, data))
        .filter((s): s is SleepData => s !== null),
      heartRate: dailySummaries.map(({ date,data }) => this.normalizeHeartRate(date,data)).filter((item):item is HeartRateData => item !== null),
      dailySummaries: dailySummaries.map(({ date, data }) =>
        this.normalizeDailySummary(date, data)
      ),
      vo2max: [],
      primaryDeviceName,
    }
  }
}

// Singleton instance
export const garminAdapter = new GarminAdapter()
