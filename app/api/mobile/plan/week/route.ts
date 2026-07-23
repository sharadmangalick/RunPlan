/**
 * GET /api/mobile/plan/week
 *
 * Returns the current week's training plan in mobile-friendly format.
 *
 * Response:
 * {
 *   "week_start": "2026-05-18",
 *   "summary": "This week keeps your volume steady...",
 *   "days": [
 *     { "date": "2026-05-18", "day_name": "Sunday", "workout_type": "rest", ... }
 *   ]
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { generateTrainingPlan } from '@/lib/training/planner'
import { analyzeTrainingData } from '@/lib/training/analyzer'
import { getUnifiedPlatformData } from '@/lib/data'
import type { TrainingConfig } from '@/lib/database.types'

const DAYS_ORDER = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const DAYS_DISPLAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function getWeekStart(): Date {
  const now = new Date()
  const day = now.getDay() // 0 = Sunday
  const diff = now.getDate() - day
  const weekStart = new Date(now)
  weekStart.setDate(diff)
  weekStart.setHours(0, 0, 0, 0)
  return weekStart
}

function formatDate(date: Date): string {
  return date.toISOString().split('T')[0]
}

function estimateDuration(distanceMiles: number | null, workoutType: string): number | null {
  if (!distanceMiles) return null
  const pace = workoutType === 'tempo' ? 8.5 : workoutType === 'intervals' ? 8 : 10
  return Math.round(distanceMiles * pace)
}

function mapEffort(workoutType: string): string | null {
  switch (workoutType) {
    case 'easy': return 'easy'
    case 'long_run': return 'easy'
    case 'tempo': return 'moderate'
    case 'intervals': return 'hard'
    case 'rest': return null
    default: return 'easy'
  }
}

function mapPurpose(workoutType: string, phase: string): string {
  switch (workoutType) {
    case 'easy': return 'Build aerobic base'
    case 'long_run': return 'Build endurance'
    case 'tempo': return 'Improve lactate threshold'
    case 'intervals': return 'Build speed and VO2max'
    case 'rest': return 'Recovery'
    default: return 'Consistency'
  }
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
      return NextResponse.json(
        { error: 'No training configuration found. Please complete onboarding first.' },
        { status: 400 }
      )
    }

    const trainingConfig = config as TrainingConfig

    // Get unified platform data from canonical store (includes all connected providers)
    const platformData = await getUnifiedPlatformData(adminClient, auth.userId, 30)
    const analysis = analyzeTrainingData(platformData)
    const plan = generateTrainingPlan(trainingConfig, analysis, 'mi')

    // Map plan days to week dates
    const weekStart = getWeekStart()
    const days = DAYS_ORDER.map((dayName, index) => {
      const date = new Date(weekStart)
      date.setDate(weekStart.getDate() + index)

      const planDay = plan.daily_plan.find(d => d.day.toLowerCase() === dayName)

      return {
        date: formatDate(date),
        day_name: DAYS_DISPLAY[index],
        workout_type: planDay?.workout_type || 'rest',
        title: planDay?.title || 'Rest',
        duration_minutes: planDay ? estimateDuration(planDay.distance_miles, planDay.workout_type) : null,
        distance_miles: planDay?.distance_miles || null,
        effort: planDay ? mapEffort(planDay.workout_type) : null,
        purpose: planDay ? mapPurpose(planDay.workout_type, plan.week_summary.training_phase) : 'Recovery',
      }
    })

    // Generate week summary
    const totalMiles = plan.week_summary.total_miles
    const phase = plan.week_summary.training_phase
    const summary = `${phase.charAt(0).toUpperCase() + phase.slice(1)} phase — ${totalMiles} miles planned this week. ${plan.week_summary.focus}`

    return NextResponse.json({
      week_start: formatDate(weekStart),
      summary,
      days,
    })
  } catch (error) {
    console.error('Mobile /plan/week error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
