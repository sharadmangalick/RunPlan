/**
 * Post-Race Email Template
 *
 * Sent when a user's race date has passed. Celebrates their training
 * and prompts them to set a new goal to maintain engagement.
 */

import { RACE_DISTANCES } from '@/lib/training/constants'

interface PostRaceContext {
  userName: string
  raceName: string
  goalDate: string
  dashboardUrl: string
}

export function generatePostRaceEmailSubject(raceName: string): string {
  return `🎉 Race day! How did your ${raceName} go?`
}

export function generatePostRaceEmailHtml(ctx: PostRaceContext): string {
  const raceDate = new Date(ctx.goalDate)
  const formattedDate = raceDate.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Congratulations!</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f5f5f5;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f5f5f5; padding: 20px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 40px 30px; text-align: center;">
              <div style="font-size: 48px; margin-bottom: 12px;">🎉</div>
              <h1 style="color: #ffffff; margin: 0 0 8px 0; font-size: 26px; font-weight: 600;">
                Congratulations, ${ctx.userName}!
              </h1>
              <p style="color: rgba(255,255,255,0.9); margin: 0; font-size: 16px;">
                Your ${ctx.raceName} was on ${formattedDate}
              </p>
            </td>
          </tr>
          <!-- Content -->
          <tr>
            <td style="padding: 30px;">
              <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px 0;">
                Whether you crushed your PR, survived the distance, or just enjoyed the experience — you showed up and did the work. That's what matters. 💪
              </p>
              <p style="font-size: 16px; color: #374151; line-height: 1.6; margin: 0 0 16px 0;">
                Your body will thank you for some easy running this week. After that, the best thing you can do is <strong>set your next goal</strong> — it keeps the momentum going.
              </p>

              <!-- What's Next Section -->
              <div style="background-color: #f0fdf4; border-radius: 8px; padding: 20px; margin: 24px 0;">
                <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #166534;">What's next?</h3>
                <ul style="margin: 0; padding-left: 20px; color: #374151; line-height: 1.8;">
                  <li>Take an easy recovery week (we'll adjust your plan automatically)</li>
                  <li>Set a new goal — another race, base building, or just stay fit</li>
                  <li>Your weekly plans keep coming every Monday either way</li>
                </ul>
              </div>

              <div style="text-align: center; margin: 28px 0;">
                <a href="${ctx.dashboardUrl}" style="display: inline-block; background: linear-gradient(135deg, #10b981, #059669); color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 16px; font-weight: 600;">
                  Set Your Next Goal →
                </a>
              </div>

              <p style="font-size: 14px; color: #6b7280; line-height: 1.5; margin: 16px 0 0 0; text-align: center;">
                No pressure — if you just want to maintain fitness, that's a goal too.
              </p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding: 20px 30px; background-color: #f9fafb; text-align: center; border-top: 1px solid #e5e7eb;">
              <p style="margin: 0; font-size: 13px; color: #6b7280;">
                <a href="https://runplan.fun" style="color: #10b981; text-decoration: none;">RunPlan</a> — Your AI running coach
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
 * Check if a user's race date has passed (within the last 7 days).
 * We only send the post-race email once, in the week after the race.
 */
export function isRaceJustPassed(goalDate: string | null): boolean {
  if (!goalDate) return false
  const race = new Date(goalDate)
  const now = new Date()
  const daysSinceRace = (now.getTime() - race.getTime()) / (24 * 60 * 60 * 1000)
  // Race passed within the last 7 days (send on the first cron run after race day)
  return daysSinceRace >= 0 && daysSinceRace <= 7
}
