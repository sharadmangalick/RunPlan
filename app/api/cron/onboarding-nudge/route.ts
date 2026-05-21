import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { Resend } from 'resend'
import { generateNudgeEmailHtml, generateNudgeEmailSubject } from '@/lib/emails/onboarding-nudge'

// Lazy initialize Resend
let resend: Resend | null = null
function getResend(): Resend {
  if (!resend) {
    resend = new Resend(process.env.RESEND_API_KEY)
  }
  return resend
}

function verifyCronSecret(request: NextRequest): boolean {
  const authHeader = request.headers.get('authorization')
  if (!authHeader) return false
  return authHeader === `Bearer ${process.env.CRON_SECRET}`
}

/**
 * GET /api/cron/onboarding-nudge
 *
 * Runs daily. Sends nudge emails to users who haven't completed onboarding:
 * - 24h after signup with no platform connected → "connect_platform" nudge
 * - 48h after signup with platform but no goals → "set_goals" nudge
 *
 * Only sends one nudge per type per user (tracked via email_history).
 */
export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createAdminClient()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
  const dashboardUrl = `${appUrl}/dashboard`

  const results = { connect_nudges: 0, goals_nudges: 0, errors: 0, skipped: 0 }

  try {
    // Get users who signed up 24-72h ago and haven't completed onboarding
    const now = new Date()
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const seventyTwoHoursAgo = new Date(now.getTime() - 72 * 60 * 60 * 1000)

    // Find users with incomplete onboarding (signed up 24-72h ago)
    const { data: profiles, error: profileError } = await (supabase as any)
      .from('user_profiles')
      .select('id, email, name, onboarding_status, created_at')
      .in('onboarding_status', ['not_started', 'platform_connected'])
      .lt('created_at', twentyFourHoursAgo.toISOString())
      .gt('created_at', seventyTwoHoursAgo.toISOString())

    if (profileError) {
      console.error('Error fetching profiles:', profileError)
      return NextResponse.json({ error: 'Database error' }, { status: 500 })
    }

    if (!profiles || profiles.length === 0) {
      return NextResponse.json({ message: 'No users need nudging', ...results })
    }

    for (const profile of profiles as any[]) {
      try {
        const nudgeType = profile.onboarding_status === 'not_started'
          ? 'connect_platform' as const
          : 'set_goals' as const

        // For "connect_platform" nudge: must be 24h+ after signup
        // For "set_goals" nudge: must be 48h+ after signup
        const createdAt = new Date(profile.created_at)
        const hoursSinceSignup = (now.getTime() - createdAt.getTime()) / (60 * 60 * 1000)

        if (nudgeType === 'set_goals' && hoursSinceSignup < 48) {
          results.skipped++
          continue
        }

        // Check if we already sent this nudge type (via email_history with platform='system')
        const { data: existingEmail } = await (supabase as any)
          .from('email_history')
          .select('id')
          .eq('user_id', profile.id)
          .eq('platform', 'system')
          .eq('error_message', `nudge_${nudgeType}`)
          .limit(1)

        if (existingEmail && existingEmail.length > 0) {
          results.skipped++
          continue
        }

        // Send the nudge email
        const subject = generateNudgeEmailSubject(nudgeType, profile.name)
        const html = generateNudgeEmailHtml(nudgeType, profile.name, dashboardUrl)

        const { error: sendError } = await getResend().emails.send({
          from: 'RunPlan <noreply@runplan.fun>',
          to: profile.email,
          subject,
          html,
        })

        if (sendError) {
          console.error(`Failed to send nudge to ${profile.email}:`, sendError)
          results.errors++
          continue
        }

        // Record in email_history to prevent duplicate sends
        await (supabase as any).from('email_history').insert({
          user_id: profile.id,
          platform: 'system',
          status: 'sent',
          error_message: `nudge_${nudgeType}`,
        })

        if (nudgeType === 'connect_platform') {
          results.connect_nudges++
        } else {
          results.goals_nudges++
        }
      } catch (err) {
        console.error(`Error processing nudge for ${profile.id}:`, err)
        results.errors++
      }
    }

    return NextResponse.json({
      message: 'Onboarding nudge cron complete',
      ...results,
    })
  } catch (error) {
    console.error('Onboarding nudge cron error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
