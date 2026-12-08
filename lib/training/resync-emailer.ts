/**
 * Resync Email Generator
 *
 * Generates an email prompting the user to reconnect their platform
 * when activity data is stale (no recent activities synced).
 */

import type { UserProfile } from '../database.types'
import type { Activity, AllPlatformData } from '../platforms/interface'
import { measuredDailyDates } from '@/lib/data/freshness'

const STALE_DATA_THRESHOLD_DAYS = 14

/**
 * Check if platform data is stale (no activities in the last N days)
 */
export function isDataStale(data: AllPlatformData | Activity[]): boolean {
  const activities = Array.isArray(data) ? data : data.activities

  const now = Date.now()
  const thresholdMs = STALE_DATA_THRESHOLD_DAYS * 24 * 60 * 60 * 1000

  let mostRecentActivity = activities.reduce((latest, activity) => {
    const activityTime = new Date(activity.date).getTime()
    return activityTime <= now && activityTime > latest ? activityTime : latest
  }, 0)
  if (!Array.isArray(data)) {
    for (const reading of measuredDailyDates(data)) {
      const date = new Date(reading).getTime()
      if (date <= now && date > mostRecentActivity) mostRecentActivity = date
    }
    for (const date of data.coverage?.completeDates || []) {
      const time = new Date(date).getTime()
      if (time <= now && time > mostRecentActivity) mostRecentActivity = time
    }
  }

  if (mostRecentActivity === 0) return true

  return (now - mostRecentActivity) > thresholdMs
}

/**
 * Generate HTML email asking user to reconnect their platform
 */
export function generateResyncEmailHtml(
  user: UserProfile,
  platforms: 'garmin'[],
  dashboardUrl: string
): string {
  const firstName = user.name?.split(' ')[0] || 'there'

  if (!platforms.length) throw new Error('No supported platform to reconnect')
  const platformLabel = 'Garmin Connect'
  const accountWord = 'account'
  const ctaLabel = 'Review Your Data Status'

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Review Your Fitness Data</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f7f7f7; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f7f7f7; padding: 32px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.06);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #f97316, #ef4444); padding: 32px; text-align: center;">
              <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 700;">🔄 Recent Data Is Missing</h1>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding: 32px;">
              <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px;">
                Hey ${firstName},
              </p>
              <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px;">
                We haven't found recent imported fitness measurements or confirmed activity coverage from your ${platformLabel} ${accountWord} in over 2 weeks. We cannot confidently tailor a new plan from current data.
              </p>
              <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 24px;">
                Sync your device with Garmin Connect, then review the received and processed timestamps on your dashboard. Reconnect only if authorization needs attention; an inactive running week alone does not mean your connection is broken.
              </p>
              <!-- CTA Button -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding: 8px 0 24px;">
                    <a href="${dashboardUrl}" style="display: inline-block; background: linear-gradient(135deg, #f97316, #ef4444); color: #ffffff; text-decoration: none; font-size: 16px; font-weight: 600; padding: 14px 32px; border-radius: 8px;">
                      ${ctaLabel} →
                    </a>
                  </td>
                </tr>
              </table>
              <p style="font-size: 14px; color: #6b7280; line-height: 1.6; margin: 0 0 8px;">
                Your next plan can use updated measurements once they have arrived and been successfully imported. Reconnecting alone does not confirm that new data is available.
              </p>
              <p style="font-size: 14px; color: #6b7280; line-height: 1.6; margin: 0;">
                If you've been taking a break from running, no worries. Confirmed coverage and recent daily measurements help us distinguish a real rest period from missing data.
              </p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding: 24px 32px; border-top: 1px solid #e5e7eb; text-align: center;">
              <p style="font-size: 12px; color: #9ca3af; margin: 0;">
                RunPlan — Your AI Running Coach
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

/**
 * Generate subject line for resync email
 */
export function generateResyncEmailSubject(): string {
  return "Your training data needs a refresh 🔄"
}
