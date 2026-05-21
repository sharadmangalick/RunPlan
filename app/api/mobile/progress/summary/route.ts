/**
 * GET /api/mobile/progress/summary
 *
 * Returns progress stats: current week mileage, runs completed, streak, trend.
 *
 * Response:
 * {
 *   "current_week_miles": 8.2,
 *   "runs_completed": 2,
 *   "planned_runs": 3,
 *   "consistency_streak": 4,
 *   "weekly_trend": [{ "week_start": "2026-05-04", "miles": 13.2 }]
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'

const METERS_TO_MILES = 0.000621371

function getWeekStart(date: Date = new Date()): Date {
  const d = new Date(date)
  const day = d.getDay()
  d.setDate(d.getDate() - day)
  d.setHours(0, 0, 0, 0)
  return d
}

function formatDate(date: Date): string {
  return date.toISOString().split('T')[0]
}

export async function GET(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const adminClient = createAdminClient()

    // Get last 6 weeks of running workouts
    const since = new Date()
    since.setDate(since.getDate() - 42) // 6 weeks

    const { data: workouts } = await (adminClient as any)
      .from('apple_health_workouts')
      .select('*')
      .eq('user_id', auth.userId)
      .eq('sport_type', 'running')
      .gte('start_time', since.toISOString())
      .order('start_time', { ascending: true })

    const runs = workouts || []

    // Get training config for planned runs
    const { data: config } = await adminClient
      .from('training_configs')
      .select('runs_per_week')
      .eq('user_id', auth.userId)
      .single()

    const plannedRuns = (config as any)?.runs_per_week || 3

    // Calculate current week stats
    const currentWeekStart = getWeekStart()
    const currentWeekRuns = runs.filter((w: any) =>
      new Date(w.start_time) >= currentWeekStart
    )
    const currentWeekMiles = currentWeekRuns.reduce(
      (sum: number, w: any) => sum + (w.distance_meters || 0) * METERS_TO_MILES, 0
    )

    // Build weekly trend (last 4-6 weeks)
    const weeklyTrend: { week_start: string; miles: number }[] = []
    for (let weeksAgo = 5; weeksAgo >= 0; weeksAgo--) {
      const weekStart = new Date(currentWeekStart)
      weekStart.setDate(weekStart.getDate() - weeksAgo * 7)
      const weekEnd = new Date(weekStart)
      weekEnd.setDate(weekEnd.getDate() + 7)

      const weekRuns = runs.filter((w: any) => {
        const t = new Date(w.start_time)
        return t >= weekStart && t < weekEnd
      })

      const miles = weekRuns.reduce(
        (sum: number, w: any) => sum + (w.distance_meters || 0) * METERS_TO_MILES, 0
      )

      if (miles > 0 || weeksAgo <= 3) {
        weeklyTrend.push({
          week_start: formatDate(weekStart),
          miles: Math.round(miles * 10) / 10,
        })
      }
    }

    // Calculate consistency streak (consecutive weeks with >= 1 run)
    let streak = 0
    for (let i = weeklyTrend.length - 1; i >= 0; i--) {
      if (weeklyTrend[i].miles > 0) {
        streak++
      } else {
        break
      }
    }

    return NextResponse.json({
      current_week_miles: Math.round(currentWeekMiles * 10) / 10,
      runs_completed: currentWeekRuns.length,
      planned_runs: plannedRuns,
      consistency_streak: streak,
      weekly_trend: weeklyTrend,
    })
  } catch (error) {
    console.error('Mobile /progress/summary error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
