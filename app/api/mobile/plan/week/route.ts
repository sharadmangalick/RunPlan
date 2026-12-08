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
import { getTrainingContext } from '@/lib/training/context'
import { MissingFitnessSourceError } from '@/lib/data/source-access'
import { addCalendarDays } from '@/lib/dates'
import { displayDistance, distanceLabel } from '@/lib/platforms/interface'

const DAYS_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const DAYS_DISPLAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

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
      .maybeSingle()

    if (configError) throw new Error(configError.message)
    if (!config) {
      return NextResponse.json(
        { error: 'No training configuration found. Please complete onboarding first.' },
        { status: 400 }
      )
    }

    const { plan,weekStart,profile,inputVersion,dataFreshness } = await getTrainingContext(adminClient,auth.userId)

    // Map plan days to week dates
    const days = DAYS_ORDER.map((dayName, index) => {

      const planDay = plan.daily_plan.find(d => d.day.toLowerCase() === dayName)

      return {
        date: addCalendarDays(weekStart,index),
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
    const summary = `${phase.charAt(0).toUpperCase() + phase.slice(1)} phase — ${displayDistance(totalMiles,profile.distance_unit)} ${distanceLabel(profile.distance_unit)} planned this week. ${plan.week_summary.focus}`

    return NextResponse.json({
      week_start: weekStart,
      input_version: inputVersion,
      data_freshness: dataFreshness,
      summary,
      days,
    })
  } catch (error) {
    if (error instanceof MissingFitnessSourceError) return NextResponse.json({ error:error.message,code:'source_required' },{ status:409 })
    console.error('Mobile /plan/week error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
