/**
 * GET /api/mobile/today
 *
 * Returns today's workout recommendation based on the user's plan.
 * Uses the existing plan generation logic, then extracts today's entry.
 *
 * Response:
 * {
 *   "date": "2026-05-20",
 *   "recommendation_status": "do | modify | rest",
 *   "title": "Easy Run",
 *   "description": "Run easy for 35 minutes.",
 *   "duration_minutes": 35,
 *   "distance_miles": null,
 *   "effort": "easy",
 *   "reason": "...",
 *   "warnings": [],
 *   "actions": ["mark_complete", "skip", "give_feedback"]
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { generateTrainingPlan, DayPlan } from '@/lib/training/planner'
import { analyzeTrainingData } from '@/lib/training/analyzer'
import type { TrainingConfig } from '@/lib/database.types'
import type { AllPlatformData } from '@/lib/platforms/interface'

const DAYS_OF_WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function getTodayDateString(): string {
  return new Date().toISOString().split('T')[0]
}

function getDayOfWeek(): string {
  return DAYS_OF_WEEK[new Date().getDay()]
}

function mapWorkoutTypeToEffort(type: string): string | null {
  switch (type) {
    case 'easy': return 'easy'
    case 'long_run': return 'easy'
    case 'tempo': return 'moderate'
    case 'intervals': return 'hard'
    case 'rest': return null
    default: return 'easy'
  }
}

function generateReason(dayPlan: DayPlan, phase: string): string {
  if (dayPlan.workout_type === 'rest') {
    return 'Rest days help your body recover and adapt. You earn fitness on rest days.'
  }
  if (dayPlan.workout_type === 'easy') {
    return 'Easy runs build aerobic base without adding stress. Keep it conversational.'
  }
  if (dayPlan.workout_type === 'long_run') {
    return 'The long run builds endurance. Keep the effort easy and enjoy the time on your feet.'
  }
  if (dayPlan.workout_type === 'tempo') {
    return 'Tempo runs improve your lactate threshold. Run at a comfortably hard effort.'
  }
  return `This ${phase} phase workout supports your current training cycle.`
}

export async function GET(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const adminClient = createAdminClient()

    // Get training config
    const { data: config, error: configError } = await adminClient
      .from('training_configs')
      .select('*')
      .eq('user_id', auth.userId)
      .single()

    if (configError || !config) {
      // No config yet — return a gentle rest/setup prompt
      return NextResponse.json({
        date: getTodayDateString(),
        recommendation_status: 'rest',
        title: 'Set Up Your Plan',
        description: 'Complete your goals setup to get personalized recommendations.',
        duration_minutes: null,
        distance_miles: null,
        effort: null,
        reason: 'Once your plan is configured, RunPlan will tell you exactly what to do each day.',
        warnings: [],
        actions: [],
      })
    }

    const trainingConfig = config as TrainingConfig

    // Build minimal platform data from Apple Health workouts
    const platformData = await buildAppleHealthPlatformData(adminClient, auth.userId)

    // Analyze and generate plan
    const analysis = analyzeTrainingData(platformData)
    const plan = generateTrainingPlan(trainingConfig, analysis, 'mi')

    // Find today's workout
    const today = getDayOfWeek()
    const todayPlan = plan.daily_plan.find(d => d.day.toLowerCase() === today)

    if (!todayPlan || todayPlan.workout_type === 'rest') {
      return NextResponse.json({
        date: getTodayDateString(),
        recommendation_status: 'rest',
        title: 'Rest Day',
        description: todayPlan?.description || 'Take it easy today. Recovery is part of the plan.',
        duration_minutes: null,
        distance_miles: null,
        effort: null,
        reason: 'Rest days help your body recover and adapt to training stress. You earn fitness on these days.',
        warnings: [],
        actions: ['give_feedback'],
      })
    }

    // Determine recommendation status based on recovery
    let status: 'do' | 'modify' | 'rest' = 'do'
    const warnings: string[] = []

    if (analysis.resting_hr.available && analysis.resting_hr.status === 'concern') {
      status = 'modify'
      warnings.push('Your resting heart rate is elevated. Consider reducing intensity.')
    }
    if (analysis.sleep.available && analysis.sleep.status === 'concern') {
      status = 'modify'
      warnings.push('Your sleep has been below optimal. Listen to your body.')
    }

    // Estimate duration from distance (assume ~10min/mile for easy, ~8:30 for tempo)
    let durationMinutes: number | null = null
    if (todayPlan.distance_miles) {
      const paceMinPerMile = todayPlan.workout_type === 'tempo' ? 8.5 : 10
      durationMinutes = Math.round(todayPlan.distance_miles * paceMinPerMile)
    }

    return NextResponse.json({
      date: getTodayDateString(),
      recommendation_status: status,
      title: todayPlan.title,
      description: todayPlan.description,
      duration_minutes: durationMinutes,
      distance_miles: todayPlan.distance_miles,
      effort: mapWorkoutTypeToEffort(todayPlan.workout_type),
      reason: generateReason(todayPlan, plan.week_summary.training_phase),
      warnings,
      actions: ['mark_complete', 'skip', 'give_feedback'],
    })
  } catch (error) {
    console.error('Mobile /today error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * Build AllPlatformData from Apple Health workouts stored in DB.
 * This mirrors what Garmin/Strava adapters produce.
 */
async function buildAppleHealthPlatformData(adminClient: any, userId: string): Promise<AllPlatformData> {
  // Get recent workouts (last 28 days)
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

  return {
    activities,
    sleep: [],
    heartRate: [],
    dailySummaries: [],
  }
}
