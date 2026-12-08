/**
 * GET /api/mobile/insights/latest
 *
 * Returns the latest coaching insights for the user.
 * Uses the existing insights engine from /lib/training/insights.ts
 *
 * Response:
 * {
 *   "weekly_coach_note": { title, body, status, watchout, recommendation },
 *   "latest_workout_insight": { title, body, classification } | null
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { getTrainingContext } from '@/lib/training/context'
import { MissingFitnessSourceError } from '@/lib/data/source-access'
import type { TrainingPlan } from '@/lib/training/planner'
import { addCalendarDays } from '@/lib/dates'
import { generateTrainingInsights, type TrainingInsight } from '@/lib/training/insights'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Activity } from '@/lib/platforms/interface'

function classifyWorkout(activity: Activity): string {
  if (!activity.avg_hr) return 'easy'
  // Simple classification based on heart rate
  if (activity.avg_hr > 160) return 'hard'
  if (activity.avg_hr > 145) return 'moderate'
  return 'easy'
}

function determineWeekStatus(insights: TrainingInsight[]): string {
  const hasWarning = insights.some(i => i.tone === 'warning')
  const hasGuidance = insights.some(i => i.tone === 'guidance')
  const hasKudos = insights.some(i => i.tone === 'kudos')

  if (hasWarning) return 'too_much'
  if (hasKudos && !hasGuidance) return 'productive'
  return 'stable'
}

export async function GET(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const adminClient = createAdminClient()

    // Get training config
    const { data: config,error:configError } = await adminClient
      .from('training_configs')
      .select('*')
      .eq('user_id', auth.userId)
      .maybeSingle()

    if (configError) throw new Error(configError.message)
    if (!config) {
      return NextResponse.json({
        weekly_coach_note: {
          title: 'Getting started',
          body: 'Complete your goals setup and connect Apple Health to get personalized coaching insights.',
          status: 'stable',
          watchout: null,
          recommendation: 'Set up your goals to unlock weekly coaching notes.',
        },
        latest_workout_insight: null,
      })
    }

    const { platformData,analysis,weekStart,profile } = await getTrainingContext(adminClient,auth.userId)
    const db: SupabaseClient = adminClient
    const { data:prior,error:priorError } = await db.from('plan_history').select('plan_json').eq('user_id',auth.userId).eq('week_start_date',addCalendarDays(weekStart,-7)).maybeSingle()
    if (priorError) throw new Error(priorError.message)

    // Generate insights using existing engine
    const insights = generateTrainingInsights({
      platformData,
      analysis,
      priorWeekPlan: prior?.plan_json as TrainingPlan | null,
      platform: null,
      unit: profile.distance_unit || 'mi',
    })
    const status = determineWeekStatus(insights)

    // Build weekly coach note from insights
    const primaryInsights = insights.slice(0, 3)
    const body = primaryInsights.map(i => i.message).join(' ')
    const title = primaryInsights.length > 0 ? primaryInsights[0].title : 'Steady week'

    const watchout = insights.find(i => i.tone === 'warning' || i.tone === 'guidance')
    const recommendation = insights.find(i => i.category === 'volume' || i.category === 'consistency')

    // Latest workout insight
    let latestWorkoutInsight = null
    if (platformData.activities.length > 0) {
      const latest = platformData.activities[0]
      const classification = classifyWorkout(latest)
      latestWorkoutInsight = {
        title: `${latest.name || 'Run'} — ${classification} effort`,
        body: latest.avg_hr
          ? `Your average heart rate was ${latest.avg_hr} bpm over ${latest.duration_minutes.toFixed(0)} minutes. RunPlan classified this as ${classification} effort.`
          : `You completed ${latest.duration_minutes.toFixed(0)} minutes of ${latest.type} activity.`,
        classification,
      }
    }

    return NextResponse.json({
      weekly_coach_note: {
        title,
        body: body || 'Your training is on track. Keep showing up consistently.',
        status,
        watchout: watchout?.message || null,
        recommendation: recommendation?.message || 'Keep next week steady and prioritize easy effort.',
      },
      latest_workout_insight: latestWorkoutInsight,
    })
  } catch (error) {
    if (error instanceof MissingFitnessSourceError) return NextResponse.json({ error:error.message,code:'source_required' },{ status:409 })
    console.error('Mobile /insights/latest error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
