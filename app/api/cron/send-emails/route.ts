import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { decryptTokens, encryptTokens } from '@/lib/encryption'
import { GarminAdapter } from '@/lib/platforms/garmin/adapter'
import { getWebhookHealthData, mergeWithWebhookData } from '@/lib/platforms/garmin/webhook-data'
import { StravaAdapter } from '@/lib/platforms/strava/adapter'
import { analyzeTrainingData } from '@/lib/training/analyzer'
import { generateTrainingPlan } from '@/lib/training/planner'
import { computeAdaptations } from '@/lib/training/adaptations'
import { generateEmailHtml, generateEmailSubject } from '@/lib/training/emailer'
import { isDataStale, generateResyncEmailHtml, generateResyncEmailSubject } from '@/lib/training/resync-emailer'
import { isRaceJustPassed, generatePostRaceEmailHtml, generatePostRaceEmailSubject } from '@/lib/emails/post-race'
import { generateTrainingInsights } from '@/lib/training/insights'
import { calculateUpdatedBaseline } from '@/lib/training/mileage-calculator'
import { ingestPlatformData, getUnifiedPlatformData } from '@/lib/data'
import { Resend } from 'resend'
import type { GarminOAuthTokens, StravaTokens, AllPlatformData } from '@/lib/platforms/interface'
import type { TrainingConfig, UserProfile, PlatformConnection } from '@/lib/database.types'
import type { DistanceUnit } from '@/lib/platforms/interface'
import { RACE_DISTANCES, RACE_NAMES } from '@/lib/training/constants'

// Lazy initialize Resend to avoid build-time errors
let resend: Resend | null = null
function getResend(): Resend {
  if (!resend) {
    resend = new Resend(process.env.RESEND_API_KEY)
  }
  return resend
}

// Verify cron secret for scheduled calls
function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = request.headers.get('authorization')?.replace('Bearer ', '')
  return cronSecret === process.env.CRON_SECRET
}

// Get day name
function getDayName(): string {
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  return days[new Date().getDay()]
}

// Get current hour
function getCurrentHour(): number {
  return new Date().getHours()
}

export async function POST(request: NextRequest) {
  try {
    // Check for manual trigger
    const isManualTrigger = request.headers.get('x-manual-trigger') === 'true'
    let specificUserId: string | null = null

    if (isManualTrigger) {
      const body = await request.json().catch(() => ({}))
      specificUserId = body.user_id || null
      // If no user_id specified, skip the day filter entirely (send to all active users)
      if (!specificUserId && body.send_all) {
        specificUserId = '__all__'
      }
    } else {
      // Verify cron secret for automated calls
      if (!verifyCronSecret(request)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
    }

    const supabase = createAdminClient()
    const currentDay = getDayName()
    const currentHour = getCurrentHour()

    // Query training configs with user profiles
    let configQuery = supabase
      .from('training_configs')
      .select(`
        *,
        user_profiles!inner(id, email, name, preferred_platform, distance_unit)
      `)
      .eq('email_enabled', true)

    if (specificUserId && specificUserId !== '__all__') {
      configQuery = configQuery.eq('user_id', specificUserId)
    } else if (!specificUserId) {
      configQuery = configQuery.eq('email_day', currentDay)
    }
    // If specificUserId === '__all__', no day filter is applied

    const { data: configsWithProfiles, error: configError } = await configQuery as { data: any[] | null; error: any }

    if (configError) {
      console.error('Config query error:', configError)
      return NextResponse.json({ error: `Database error: ${configError.message}` }, { status: 500 })
    }

    if (!configsWithProfiles || configsWithProfiles.length === 0) {
      return NextResponse.json({
        message: 'No users to email',
        day: currentDay,
        hour: currentHour,
      })
    }

    // Fetch platform connections for these users
    const userIds = configsWithProfiles.map((c: any) => c.user_id)
    const { data: allConnections, error: connError } = await supabase
      .from('platform_connections')
      .select('id, user_id, platform, tokens_encrypted, iv, status')
      .in('user_id', userIds)
      .eq('status', 'active') as { data: any[] | null; error: any }

    if (connError) {
      console.error('Connections query error:', connError)
      return NextResponse.json({ error: `Database error: ${connError.message}` }, { status: 500 })
    }

    // Combine the data
    const usersToEmail = configsWithProfiles.map((config: any) => ({
      ...config,
      platform_connections: allConnections?.filter((c: any) => c.user_id === config.user_id) || []
    })).filter((u: any) => u.platform_connections.length > 0)

    if (usersToEmail.length === 0) {
      return NextResponse.json({
        message: 'No users with active platform connections',
        day: currentDay,
        hour: currentHour,
      })
    }

    const results = {
      sent: 0,
      failed: 0,
      skipped: 0,
      errors: [] as string[],
    }

    // Deduplication: check which users already received an email in the last 23 hours
    const twentyThreeHoursAgo = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString()
    const { data: recentEmails } = await (supabase as any)
      .from('email_history')
      .select('user_id')
      .in('user_id', userIds)
      .eq('status', 'sent')
      .gte('created_at', twentyThreeHoursAgo)

    const alreadySentUserIds = new Set(
      (recentEmails || []).map((e: any) => e.user_id)
    )

    // Process each user
    console.log(`Processing ${usersToEmail.length} users for email (${alreadySentUserIds.size} already sent recently)`)

    for (const userData of usersToEmail) {
      try {
        const config = userData as TrainingConfig & { user_profiles: UserProfile; platform_connections: PlatformConnection[] }
        const profile = config.user_profiles
        const connections = config.platform_connections

        // Skip if this user already received an email recently (deduplication)
        if (alreadySentUserIds.has(profile.id)) {
          console.log(`Skipping ${profile.email} — already sent within last 23 hours`)
          results.skipped++
          continue
        }

        console.log(`Processing user: ${profile.email}, connections: ${connections.length}`)

        // Find the preferred platform connection (used for stale check + email metadata)
        const preferredPlatform = profile.preferred_platform || 'garmin'
        const connection = connections.find(c => c.platform === preferredPlatform && c.status === 'active')
          || connections.find(c => c.status === 'active')

        if (!connection) {
          results.errors.push(`No active connection for user ${profile.email}`)
          results.failed++
          continue
        }

        // Fetch and ingest data from ALL active connections into canonical store
        const activeConnections = connections.filter(c => c.status === 'active')
        console.log(`Fetching data from ${activeConnections.length} connection(s): ${activeConnections.map(c => c.platform).join(', ')}`)

        for (const conn of activeConnections) {
          try {
            let connData: AllPlatformData

            if (conn.platform === 'garmin') {
              let tokens = decryptTokens<GarminOAuthTokens>(conn.tokens_encrypted, conn.iv)
              const adapter = new GarminAdapter()
              if (!adapter.isTokenValid(tokens)) {
                const refreshResult = await adapter.refreshTokens(tokens)
                if (refreshResult.success && refreshResult.tokens) {
                  tokens = refreshResult.tokens as GarminOAuthTokens
                  const encrypted = encryptTokens(tokens)
                  await (supabase as any).from('platform_connections').update({
                    tokens_encrypted: encrypted.tokens_encrypted,
                    iv: encrypted.iv,
                    updated_at: new Date().toISOString(),
                  }).eq('id', conn.id)
                }
              }
              connData = await adapter.getAllData(tokens, 30)

              // Merge in webhook-delivered health data
              const webhookData = await getWebhookHealthData(supabase, profile.id, 30)
              connData = mergeWithWebhookData(connData, webhookData)
            } else if (conn.platform === 'strava') {
              const tokens = decryptTokens<StravaTokens>(conn.tokens_encrypted, conn.iv)
              const adapter = new StravaAdapter()
              connData = await adapter.getAllData(tokens, 30)
            } else {
              // apple_health or future providers — data already in canonical store via push
              continue
            }

            // Ingest into canonical store (deduplicates across providers)
            await ingestPlatformData({
              supabase,
              userId: profile.id,
              provider: conn.platform as 'garmin' | 'strava',
              platformData: connData,
            })
          } catch (connErr) {
            console.error(`Error fetching from ${conn.platform} for ${profile.email}:`, connErr)
            // Continue with other connections
          }
        }

        // Read unified, deduplicated data from canonical store
        const platformData = await getUnifiedPlatformData(supabase, profile.id, 30)
        console.log(`Unified platform data: ${platformData.activities.length} activities, ${platformData.sleep.length} sleep days, ${platformData.dailySummaries.length} daily summaries`)

        // Check if data is stale — send resync email instead of a plan
        if (isDataStale(platformData.activities)) {
          console.log(`Data is stale for ${profile.email} — sending resync email`)
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
          // Determine which platforms are stale (user may have multiple connections)
          const stalePlatforms = connections
            .map(c => c.platform as 'garmin' | 'strava')
            .filter((v, i, a) => a.indexOf(v) === i) // dedupe
          const resyncHtml = generateResyncEmailHtml(profile, stalePlatforms, `${appUrl}/dashboard`)
          const resyncSubject = generateResyncEmailSubject()

          const { error: sendError } = await getResend().emails.send({
            from: 'RunPlan <noreply@runplan.fun>',
            to: profile.email,
            subject: resyncSubject,
            html: resyncHtml,
          })

          if (sendError) {
            throw new Error(`Resync email send error: ${sendError.message}`)
          }

          await (supabase as any).from('email_history').insert({
            user_id: profile.id,
            platform: connection.platform,
            status: 'sent',
            error_message: 'resync_prompt',
          })

          results.sent++
          continue
        }

        // Check if race just passed — send congratulations email instead of plan
        if (config.goal_category === 'race' && isRaceJustPassed(config.goal_date)) {
          console.log(`Race just passed for ${profile.email} — sending post-race email`)
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
          const raceName = RACE_NAMES[config.goal_type] || 'race'

          // Only send once (check if we already sent a post-race email)
          const { data: existingPostRace } = await (supabase as any)
            .from('email_history')
            .select('id')
            .eq('user_id', profile.id)
            .eq('platform', 'system')
            .eq('error_message', 'post_race')
            .limit(1)

          if (!existingPostRace || existingPostRace.length === 0) {
            const postRaceHtml = generatePostRaceEmailHtml({
              userName: profile.name,
              raceName,
              goalDate: config.goal_date!,
              dashboardUrl: `${appUrl}/dashboard`,
            })
            const postRaceSubject = generatePostRaceEmailSubject(raceName)

            const { error: sendError } = await getResend().emails.send({
              from: 'RunPlan <noreply@runplan.fun>',
              to: profile.email,
              subject: postRaceSubject,
              html: postRaceHtml,
            })

            if (sendError) {
              console.error(`Failed to send post-race email to ${profile.email}:`, sendError)
            } else {
              await (supabase as any).from('email_history').insert({
                user_id: profile.id,
                platform: 'system',
                status: 'sent',
                error_message: 'post_race',
              })
              results.sent++
            }
            continue
          }
          // If already sent post-race email, fall through to normal plan generation
        }

        // Calculate updated baseline from actual training history
        const baselineUpdate = calculateUpdatedBaseline(platformData.activities, config.current_weekly_mileage)
        console.log(`Baseline update for ${profile.email}:`, {
          previous: baselineUpdate.previousBaseline,
          new: baselineUpdate.newBaseline,
          change: `${baselineUpdate.changePercent > 0 ? '+' : ''}${baselineUpdate.changePercent}%`,
          reasoning: baselineUpdate.reasoning
        })

        // Update baseline in database if changed
        if (baselineUpdate.newBaseline !== baselineUpdate.previousBaseline) {
          const { error: updateError } = await (supabase as any)
            .from('training_configs')
            .update({ current_weekly_mileage: baselineUpdate.newBaseline })
            .eq('user_id', profile.id)

          if (updateError) {
            console.error(`Failed to update baseline for ${profile.email}:`, updateError)
            // Continue anyway - use new baseline for this plan generation
          } else {
            console.log(`✓ Updated baseline: ${baselineUpdate.previousBaseline} → ${baselineUpdate.newBaseline} mi/week`)
          }

          // Update config object with new baseline for plan generation
          config.current_weekly_mileage = baselineUpdate.newBaseline
        }

        // Analyze data
        const analysis = analyzeTrainingData(platformData)

        // Get user's distance unit preference
        const distanceUnit = (profile as any).distance_unit as DistanceUnit || 'mi'

        // Calculate phase for adaptations context
        const weeksToRace = config.goal_date
          ? Math.max(0, Math.floor((new Date(config.goal_date).getTime() - Date.now()) / (7 * 24 * 60 * 60 * 1000)))
          : null
        const taperWeeks = config.taper_weeks ?? 3
        const phase = config.goal_category === 'race' && weeksToRace !== null
          ? (weeksToRace > 12 ? 'base' : weeksToRace > 3 + taperWeeks ? 'build' : weeksToRace > taperWeeks ? 'peak' : weeksToRace > 0 ? 'taper' : 'race_week')
          : config.goal_type === 'maintain_fitness' ? 'maintenance' : 'build'

        // Parse goal pace for pace personalization
        let goalPaceMinPerMile: number | null = null
        if (config.goal_time_minutes) {
          const dist = (config.goal_type === 'custom' || config.goal_type === 'ultra') && config.custom_distance_miles
            ? config.custom_distance_miles
            : RACE_DISTANCES[config.goal_type] || 26.2
          goalPaceMinPerMile = config.goal_time_minutes / dist
        }

        // Compute adaptations
        const adaptations = computeAdaptations(
          analysis,
          platformData,
          phase,
          goalPaceMinPerMile,
          null,
          config.preferred_long_run_day,
          connection.platform as 'garmin' | 'strava'
        )

        // Generate training plan (with updated baseline and adaptations)
        const plan = generateTrainingPlan(config, analysis, distanceUnit, adaptations)

        // Fetch prior week's plan for compliance insights
        let priorWeekPlan = null
        try {
          const lastMonday = new Date()
          const dayOfWeek = lastMonday.getDay()
          const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
          lastMonday.setDate(lastMonday.getDate() + mondayOffset - 7)
          const weekStartDate = lastMonday.toISOString().split('T')[0]

          const { data: planHistory } = await (supabase as any)
            .from('plan_history')
            .select('plan_json')
            .eq('user_id', profile.id)
            .eq('week_start_date', weekStartDate)
            .single()

          if (planHistory?.plan_json) {
            priorWeekPlan = planHistory.plan_json
          }
        } catch {
          // plan_history may not exist yet or no prior plan — that's fine
        }

        // Generate training insights
        const trainingInsights = generateTrainingInsights({
          platformData,
          analysis,
          priorWeekPlan,
          platform: connection.platform as 'garmin' | 'strava',
          unit: distanceUnit,
        })

        // Generate email
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
        const goalsUrl = `${appUrl}/dashboard`
        const emailHtml = generateEmailHtml(profile, config, analysis, plan, platformData, goalsUrl, connection.platform as 'garmin' | 'strava', distanceUnit, adaptations.insights, trainingInsights)
        const emailSubject = generateEmailSubject(config)

        // Send email via Resend
        // Note: Using Resend's test domain. For production, verify your own domain in Resend.
        console.log(`Sending email to: ${profile.email}`)
        console.log(`Subject: ${emailSubject}`)

        const { data: sendData, error: sendError } = await getResend().emails.send({
          from: 'RunPlan <noreply@runplan.fun>',
          to: profile.email,
          subject: emailSubject,
          html: emailHtml,
        })

        console.log('Resend response:', { sendData, sendError })

        if (sendError) {
          throw new Error(`Email send error: ${sendError.message}`)
        }

        // Record email in history
        await (supabase as any).from('email_history').insert({
          user_id: profile.id,
          platform: connection.platform,
          status: 'sent',
        })

        results.sent++
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Unknown error'
        results.errors.push(errorMsg)
        results.failed++

        // Record failed email
        const failedProfile = (userData as any).user_profiles as UserProfile
        await (supabase as any).from('email_history').insert({
          user_id: failedProfile.id,
          platform: 'garmin',
          status: 'failed',
          error_message: errorMsg,
        })
      }
    }

    return NextResponse.json({
      message: `Processed ${usersToEmail.length} users`,
      results,
    })
  } catch (error) {
    console.error('Cron error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  }
}

// GET for Vercel Cron
export async function GET(request: NextRequest) {
  return POST(request)
}
