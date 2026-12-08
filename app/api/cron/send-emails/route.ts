import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { generateEmailHtml, generateEmailSubject } from '@/lib/training/emailer'
import { isDataStale, generateResyncEmailHtml, generateResyncEmailSubject } from '@/lib/training/resync-emailer'
import { isRaceJustPassed, generatePostRaceEmailHtml, generatePostRaceEmailSubject } from '@/lib/emails/post-race'
import { generateTrainingInsights } from '@/lib/training/insights'
import { calculateUpdatedBaseline } from '@/lib/training/mileage-calculator'
import { getCanonicalData } from '@/lib/data'
import { authorizeEmailTrigger } from '@/lib/auth/email-trigger'
import { deliverWeeklyEmail, resumeWeeklyEmail, PLAN_EMAIL_HISTORY_FILTER } from '@/lib/emails/delivery'
import type { TrainingConfig, UserProfile, PlatformConnection } from '@/lib/database.types'
import type { DistanceUnit } from '@/lib/platforms/interface'
import { RACE_NAMES } from '@/lib/training/constants'
import { getTrainingContext } from '@/lib/training/context'
import { syncUserFitnessData } from '@/lib/data/sync'
import { isEmailDue, addCalendarDays, DEFAULT_TIME_ZONE } from '@/lib/dates'
import { trackScheduledRun } from '@/lib/data/scheduler'

export const maxDuration = 300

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
    const authorization = await authorizeEmailTrigger(request)
    if (authorization instanceof NextResponse) return authorization
    const specificUserId = authorization.userId

    const supabase = createAdminClient()
    const currentDay = getDayName()
    const currentHour = getCurrentHour()

    // Query training configs with user profiles
    let configQuery = supabase
      .from('training_configs')
      .select(`
        *,
        user_profiles!inner(id, email, name, preferred_platform, distance_unit, timezone)
      `)
      .eq('email_enabled', true)

    if (specificUserId && specificUserId !== '__all__') {
      configQuery = configQuery.eq('user_id', specificUserId)
    }
    // If specificUserId === '__all__', no day filter is applied

    const { data: queriedConfigs, error: configError } = await configQuery as { data: any[] | null; error: any }

    if (configError) {
      console.error('Config query error:', configError)
      return NextResponse.json({ error: `Database error: ${configError.message}` }, { status: 500 })
    }

    const configsWithProfiles = queriedConfigs?.filter(config => specificUserId || isEmailDue(config.email_day,config.email_time,config.user_profiles.timezone || DEFAULT_TIME_ZONE))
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
      .eq('status', 'active').eq('platform', 'garmin') as { data: any[] | null; error: any }

    if (connError) {
      console.error('Connections query error:', connError)
      return NextResponse.json({ error: `Database error: ${connError.message}` }, { status: 500 })
    }

    const { data:pendingDeliveries,error:pendingError } = await supabase.from('email_deliveries').select('user_id')
      .in('user_id',userIds).eq('status','pending').in('message_type',['weekly','first_week'])
    if (pendingError) throw new Error(`Pending email lookup failed: ${pendingError.message}`)
    const pendingUserIds = new Set((pendingDeliveries || []).map(delivery => delivery.user_id))

    // Recover accepted sends even if the user has since disconnected their provider.
    const usersToEmail = configsWithProfiles.map((config: any) => ({
      ...config,
      platform_connections: allConnections?.filter((c: any) => c.user_id === config.user_id) || []
    })).filter((u: any) => u.platform_connections.length > 0 || pendingUserIds.has(u.user_id))

    if (usersToEmail.length === 0) {
      return NextResponse.json({
        message: 'No users with active platform connections',
        day: currentDay,
        hour: currentHour,
      })
    }

    const results = {
      sent:0,skipped:0,failed:0,errors:[] as string[],
    }

    // Deduplication: check which users already received an email in the last 23 hours
    const twentyThreeHoursAgo = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString()
    const { data: recentEmails, error: recentEmailsError } = await supabase
      .from('email_history')
      .select('user_id')
      .in('user_id', userIds)
      .eq('status', 'sent')
      .or(PLAN_EMAIL_HISTORY_FILTER)
      .gte('sent_at', twentyThreeHoursAgo)

    if (recentEmailsError) throw new Error(`Email history lookup failed: ${recentEmailsError.message}`)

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
        const send = async (subject:string,html:string,platform:string,note?:string) => {
          const outcome = await deliverWeeklyEmail(supabase,{ userId:profile.id,timeZone:profile.timezone || DEFAULT_TIME_ZONE,platform,note,
            payload:{ from:'RunPlan <noreply@runplan.fun>',to:profile.email,subject,html } })
          results[outcome]++
        }

        const resumed = await resumeWeeklyEmail(supabase,profile.id)
        if (resumed) { results[resumed]++;continue }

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
          results.skipped++
          continue
        }

        // Fetch and ingest data from ALL active connections into canonical store
        await syncUserFitnessData(supabase,profile.id)

        // Read unified, deduplicated data from canonical store
        const platformData = await getCanonicalData(supabase, profile.id, 36,profile.timezone || DEFAULT_TIME_ZONE)
        console.log(`Unified platform data: ${platformData.activities.length} activities, ${platformData.sleep.length} sleep days, ${platformData.dailySummaries.length} daily summaries`)

        // Check if data is stale — send resync email instead of a plan
        if (isDataStale(platformData)) {
          console.log(`Data is stale for ${profile.email} — sending resync email`)
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
          // Determine which platforms are stale (user may have multiple connections)
          const stalePlatforms = connections
            .map(c => c.platform as 'garmin')
            .filter((v, i, a) => a.indexOf(v) === i) // dedupe
          const resyncHtml = generateResyncEmailHtml(profile, stalePlatforms, `${appUrl}/dashboard`)
          const resyncSubject = generateResyncEmailSubject()

          await send(resyncSubject,resyncHtml,connection.platform,'resync_prompt')
          continue
        }

        // Check if race just passed — send congratulations email instead of plan
        if (config.goal_category === 'race' && isRaceJustPassed(config.goal_date)) {
          console.log(`Race just passed for ${profile.email} — sending post-race email`)
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
          const raceName = RACE_NAMES[config.goal_type] || 'race'

          // Only send once (check if we already sent a post-race email)
          const { data: existingPostRace,error:postRaceError } = await supabase
            .from('email_history')
            .select('id')
            .eq('user_id', profile.id)
            .eq('platform', 'system')
            .eq('error_message', 'post_race')
            .limit(1)

          if (postRaceError) throw new Error(`Failed to check post-race delivery: ${postRaceError.message}`)

          if (!existingPostRace || existingPostRace.length === 0) {
            const postRaceHtml = generatePostRaceEmailHtml({
              userName: profile.name,
              raceName,
              goalDate: config.goal_date!,
              dashboardUrl: `${appUrl}/dashboard`,
            })
            const postRaceSubject = generatePostRaceEmailSubject(raceName)

            await send(postRaceSubject,postRaceHtml,'system','post_race')
            continue
          }
          // If already sent post-race email, fall through to normal plan generation
        }

        // Calculate updated baseline from actual training history
        const baselineUpdate = calculateUpdatedBaseline(platformData.activities, config.current_weekly_mileage,platformData.coverage)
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
            throw new Error(`Failed to persist updated training baseline: ${updateError.message}`)
          } else {
            console.log(`✓ Updated baseline: ${baselineUpdate.previousBaseline} → ${baselineUpdate.newBaseline} mi/week`)
          }

          // Update config object with new baseline for plan generation
          config.current_weekly_mileage = baselineUpdate.newBaseline
        }

        const context = await getTrainingContext(supabase,profile.id)
        const { analysis,plan,adaptations } = context

        // Get user's distance unit preference
        const distanceUnit = (profile as any).distance_unit as DistanceUnit || 'mi'

        // Fetch prior week's plan for compliance insights
        let priorWeekPlan = null
        {
          const weekStartDate = addCalendarDays(context.weekStart,-7)

          const { data: planHistory,error:historyError } = await (supabase as any)
            .from('plan_history')
            .select('plan_json')
            .eq('user_id', profile.id)
            .eq('week_start_date', weekStartDate)
            .maybeSingle()

          if (historyError) throw new Error(`Failed to load prior weekly plan: ${historyError.message}`)

          if (planHistory?.plan_json) {
            priorWeekPlan = planHistory.plan_json
          }
        }

        // Generate training insights
        const trainingInsights = generateTrainingInsights({
          platformData:context.platformData,
          analysis,
          priorWeekPlan,
          platform: connection.platform as 'garmin',
          unit: distanceUnit,
        })

        // Generate email
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'
        const goalsUrl = `${appUrl}/dashboard`
        const emailHtml = generateEmailHtml(context.profile,context.config,analysis,plan,context.platformData,goalsUrl,connection.platform as 'garmin',context.profile.distance_unit || 'mi',adaptations.insights,trainingInsights,context.dataFreshness)
        const emailSubject = generateEmailSubject(context.config,context.profile.timezone)

        console.log(`Sending email to: ${profile.email}`)
        console.log(`Subject: ${emailSubject}`)

        await send(emailSubject,emailHtml,connection.platform)
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Unknown error'
        results.errors.push(errorMsg)
        results.failed++

        // Record failed email
        const failedProfile = (userData as any).user_profiles as UserProfile
        const { error:historyError } = await supabase.from('email_history').insert({
          user_id: failedProfile.id,
          platform: 'garmin',
          status: 'failed',
          error_message: errorMsg,
        })
        if (historyError) throw new Error(`Failed to persist delivery failure: ${historyError.message}`)
      }
    }

    return NextResponse.json({
      message: `Processed ${usersToEmail.length} users`,
      ...(results.failed ? { error:'Some email deliveries failed' } : {}),
      results,
    },{ status:results.failed ? 503 : 200 })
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
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  return trackScheduledRun(request,createAdminClient(),'weekly_email',() => POST(request))
}
