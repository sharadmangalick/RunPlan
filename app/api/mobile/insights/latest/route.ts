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
import { generateTrainingPlan } from '@/lib/training/planner'
import { analyzeTrainingData } from '@/lib/training/analyzer'
import { generateTrainingInsights, type TrainingInsight } from '@/lib/training/insights'
import type { TrainingConfig } from '@/lib/database.types'
import type { AllPlatformData, Activity } from '@/lib/platforms/interface'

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
    const { data: config } = await adminClient
      .from('training_configs')
      .select('*')
      .eq('user_id', auth.userId)
      .single()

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

    const trainingConfig = config as TrainingConfig
    const platformData = await buildAppleHealthPlatformData(adminClient, auth.userId)
    const analysis = analyzeTrainingData(platformData)
    const plan = generateTrainingPlan(trainingConfig, analysis, 'mi')

    // Generate insights using existing engine
    const insights = generateTrainingInsights({
      platformData,
      analysis,
      priorWeekPlan: plan,
      platform: null,
      unit: 'mi',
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
          : `You ran ${latest.distance_miles.toFixed(1)} miles in ${latest.duration_minutes.toFixed(0)} minutes. Nice work.`,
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
    console.error('Mobile /insights/latest error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

async function buildAppleHealthPlatformData(adminClient: any, userId: string): Promise<AllPlatformData> {
  const since = new Date()
  since.setDate(since.getDate() - 28)

  const { data: workouts } = await (adminClient as any)
    .from('apple_health_workouts')
    .select('*')
    .eq('user_id', userId)
    .gte('start_time', since.toISOString())
    .order('start_time', { ascending: false })

  if (!workouts || workouts.length === 0) {
    return { activities: [], sleep: [], heartRate: [], dailySummaries: [] }
  }

  const METERS_TO_MILES = 0.000621371
  const activities = workouts
    .filter((w: any) => w.sport_type === 'running')
    .map((w: any) => ({
      id: w.source_activity_id,
      date: new Date(w.start_time),
      type: 'run' as const,
      name: w.workout_title || 'Run',
      distance_miles: (w.distance_meters || 0) * METERS_TO_MILES,
      duration_minutes: (w.duration_seconds || 0) / 60,
      avg_hr: w.avg_hr || undefined,
      max_hr: w.max_hr || undefined,
      calories: w.active_energy_kcal || undefined,
    }))

  return { activities, sleep: [], heartRate: [], dailySummaries: [] }
}
