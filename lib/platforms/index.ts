/**
 * Platform Exports
 *
 * Central export point for all platform adapters and utilities.
 */

// Interface and types
export * from './interface'

// Garmin
export { GarminAdapter, garminAdapter } from './garmin/adapter'

// Strava
export {
  StravaClient,
  getStravaAuthUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  createStravaClient,
} from './strava/client'
export { StravaAdapter, stravaAdapter } from './strava/adapter'

// Apple Health
export { AppleHealthAdapter } from './apple-health/adapter'
export type { AppleHealthTokens } from './apple-health/adapter'

// Factory function to get adapter by platform name
import { GarminAdapter } from './garmin/adapter'
import { StravaAdapter } from './strava/adapter'
import { AppleHealthAdapter } from './apple-health/adapter'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FitnessPlatform, PlatformName } from './interface'

/**
 * Get a platform adapter by name.
 * Apple Health requires a Supabase client since it reads from DB.
 */
export function getAdapter(platform: PlatformName, supabase?: SupabaseClient): FitnessPlatform {
  switch (platform) {
    case 'garmin':
      return new GarminAdapter()
    case 'strava':
      return new StravaAdapter()
    case 'apple_health':
      if (!supabase) throw new Error('Apple Health adapter requires a Supabase client')
      return new AppleHealthAdapter(supabase)
    default:
      throw new Error(`Unknown platform: ${platform}`)
  }
}
