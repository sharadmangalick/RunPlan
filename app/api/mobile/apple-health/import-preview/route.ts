/**
 * POST /api/mobile/apple-health/import-preview
 *
 * Analyzes uploaded Apple Health workouts and returns a summary/preview.
 * Called during onboarding to show the user what we found before generating a plan.
 *
 * Request body:
 * {
 *   "source": "apple_health",
 *   "workouts": [ ... ] // Same format as /apple-health/workouts
 * }
 *
 * Response:
 * {
 *   "workouts_found": 8,
 *   "runs_found": 6,
 *   "lookback_days": 28,
 *   "estimated_weekly_mileage": 14.2,
 *   "longest_recent_run_miles": 5.1,
 *   "summary": "We found 6 runs...",
 *   "recommendation": "We'll start with 3 runs..."
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'

const METERS_TO_MILES = 0.000621371

export async function POST(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const { workouts } = await request.json()

    if (!workouts || !Array.isArray(workouts)) {
      return NextResponse.json(
        { error: 'workouts array is required' },
        { status: 400 }
      )
    }

    // Analyze the uploaded workouts
    const runs = workouts.filter((w: any) => w.sport_type === 'running')
    const totalWorkouts = workouts.length
    const totalRuns = runs.length

    // Calculate mileage from runs
    const runDistancesMiles = runs
      .map((w: any) => (w.distance_meters || 0) * METERS_TO_MILES)
      .filter((d: number) => d > 0)

    const totalMiles = runDistancesMiles.reduce((sum: number, d: number) => sum + d, 0)
    const longestRun = runDistancesMiles.length > 0 ? Math.max(...runDistancesMiles) : 0

    // Estimate weekly mileage (assume 4 weeks lookback)
    const lookbackDays = 28
    const weeksInRange = lookbackDays / 7
    const estimatedWeeklyMileage = weeksInRange > 0 ? totalMiles / weeksInRange : 0

    // Generate user-friendly summary
    let summary: string
    let recommendation: string

    if (totalRuns === 0) {
      summary = "We didn't find recent running workouts. That's okay — we'll build your plan from your goals."
      recommendation = "We'll start conservatively with easy runs and build from there."
    } else if (estimatedWeeklyMileage < 5) {
      summary = `We found ${totalRuns} run${totalRuns === 1 ? '' : 's'} from the past ${Math.round(lookbackDays / 7)} weeks. You're getting started with about ${Math.round(estimatedWeeklyMileage)} miles per week.`
      recommendation = "We'll start with short, easy runs and build gradually to avoid injury."
    } else if (estimatedWeeklyMileage < 15) {
      summary = `We found ${totalRuns} runs from the past ${Math.round(lookbackDays / 7)} weeks. You appear to be running about ${Math.round(estimatedWeeklyMileage)}–${Math.round(estimatedWeeklyMileage + 2)} miles per week.`
      recommendation = `We'll start with ${Math.min(totalRuns, 3)} runs this week and keep the long run steady before building.`
    } else {
      summary = `We found ${totalRuns} runs from the past ${Math.round(lookbackDays / 7)} weeks. You're running about ${Math.round(estimatedWeeklyMileage)} miles per week with a longest run of ${longestRun.toFixed(1)} miles.`
      recommendation = "Your base is solid. We'll maintain your current volume and add structure over the next few weeks."
    }

    return NextResponse.json({
      workouts_found: totalWorkouts,
      runs_found: totalRuns,
      lookback_days: lookbackDays,
      estimated_weekly_mileage: Math.round(estimatedWeeklyMileage * 10) / 10,
      longest_recent_run_miles: Math.round(longestRun * 10) / 10,
      summary,
      recommendation,
    })
  } catch (error) {
    console.error('Mobile import-preview error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
