/**
 * Onboarding Nudge Email Templates
 *
 * Sends reminder emails to users who haven't completed onboarding:
 * - "Connect your platform" nudge (24h after signup, no platform connected)
 * - "Set your goals" nudge (48h after signup, platform connected but no goals)
 */

type NudgeType = 'connect_platform' | 'set_goals'

export function generateNudgeEmailSubject(nudgeType: NudgeType, name: string): string {
  const displayName = name || 'Runner'
  if (nudgeType === 'connect_platform') {
    return `${displayName}, let's get your plan started 🏃`
  }
  return `${displayName}, one more step to your personalized plan`
}

export function generateNudgeEmailHtml(
  nudgeType: NudgeType,
  name: string,
  dashboardUrl: string
): string {
  const displayName = name || 'Runner'

  const content = nudgeType === 'connect_platform'
    ? getConnectPlatformContent(displayName, dashboardUrl)
    : getSetGoalsContent(displayName, dashboardUrl)

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Complete your RunPlan setup</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f5f5f5;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f5f5f5; padding: 20px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #f97316 0%, #ef4444 100%); padding: 32px 30px; text-align: center;">
              <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 600;">
                Almost there, ${displayName}!
              </h1>
            </td>
          </tr>
          <!-- Content -->
          <tr>
            <td style="padding: 30px;">
              ${content}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding: 20px 30px; background-color: #f9fafb; text-align: center; border-top: 1px solid #e5e7eb;">
              <p style="margin: 0; font-size: 13px; color: #6b7280;">
                You're receiving this because you signed up for <a href="https://runplan.fun" style="color: #f97316; text-decoration: none;">RunPlan</a>.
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

function getConnectPlatformContent(name: string, dashboardUrl: string): string {
  return `
    <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px 0;">
      Hey ${name}! You signed up for RunPlan — awesome. 🎉
    </p>
    <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px 0;">
      To get your first personalized training plan, we just need to connect your running data. It takes about 30 seconds:
    </p>
    <ol style="font-size: 15px; color: #374151; line-height: 1.8; margin: 0 0 24px 0; padding-left: 20px;">
      <li>Connect your <strong>Garmin</strong> or <strong>Strava</strong> account</li>
      <li>Tell us your running goals</li>
      <li>Get your plan delivered every Monday</li>
    </ol>
    <div style="text-align: center; margin: 24px 0;">
      <a href="${dashboardUrl}" style="display: inline-block; background: linear-gradient(135deg, #f97316, #ef4444); color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 16px; font-weight: 600;">
        Connect Your Account →
      </a>
    </div>
    <p style="font-size: 14px; color: #6b7280; line-height: 1.5; margin: 16px 0 0 0;">
      We use your recent activity data to understand your fitness level and tailor plans to where you actually are — not a generic plan off the internet.
    </p>`
}

function getSetGoalsContent(name: string, dashboardUrl: string): string {
  return `
    <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px 0;">
      Hey ${name}! Your running data is connected — great start. 💪
    </p>
    <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px 0;">
      One quick step left: <strong>set your training goals</strong> so we can build a plan that fits your schedule and ambitions.
    </p>
    <p style="font-size: 15px; color: #374151; line-height: 1.6; margin: 0 0 24px 0;">
      Whether you're training for a race, building base fitness, or recovering from injury — we'll adapt your plan week by week based on how your body responds.
    </p>
    <div style="text-align: center; margin: 24px 0;">
      <a href="${dashboardUrl}" style="display: inline-block; background: linear-gradient(135deg, #f97316, #ef4444); color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 16px; font-weight: 600;">
        Set Your Goals →
      </a>
    </div>
    <p style="font-size: 14px; color: #6b7280; line-height: 1.5; margin: 16px 0 0 0;">
      Takes less than a minute. Once set, your first personalized plan arrives next Monday.
    </p>`
}
