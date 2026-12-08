import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { getCanonicalData } from '@/lib/data'
import { getTrainingContext, MissingTrainingConfigError } from '@/lib/training/context'
import { MissingFitnessSourceError } from '@/lib/data/source-access'
import { addCalendarDays, calendarWeekStart, localDate, DEFAULT_TIME_ZONE } from '@/lib/dates'

export async function GET(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth
  try {
    const supabase = createAdminClient()
    const { data:profile,error } = await supabase.from('user_profiles').select('timezone').eq('id',auth.userId).single()
    if (error) throw new Error(error.message)
    const timeZone = (profile as { timezone:string }).timezone || DEFAULT_TIME_ZONE
    const data = await getCanonicalData(supabase,auth.userId,43,timeZone)
    const monday = calendarWeekStart(localDate(new Date(),timeZone))
    const runs = data.activities.filter(a => a.type === 'run')
    let plannedRuns = 0
    try {
      const { plan } = await getTrainingContext(supabase,auth.userId,{ upcomingOnSunday:false })
      plannedRuns = plan.daily_plan.filter(day => day.workout_type !== 'rest').length
    } catch (failure) { if (!(failure instanceof MissingTrainingConfigError)) throw failure }
    const covered = new Set(data.coverage?.completeDates || [])
    const weeklyTrend = Array.from({ length:6 },(_,i) => {
      const start = addCalendarDays(monday,(i - 5) * 7)
      const weekRuns = runs.filter(a => calendarWeekStart(localDate(a.date,timeZone)) === start)
      return { week_start:start,miles:Math.round(weekRuns.reduce((sum,a) => sum + a.distance_miles,0) * 10) / 10,
        runs:weekRuns.length,coverage_complete:Array.from({ length:7 },(_,day) => addCalendarDays(start,day)).every(date => covered.has(date)) }
    })
    let streak = 0
    for (let i = weeklyTrend.length - 1; i >= 0; i--) {
      if (i === weeklyTrend.length - 1 && weeklyTrend[i].runs === 0) continue
      if (!weeklyTrend[i].runs) break
      streak++
    }
    const current = weeklyTrend[weeklyTrend.length - 1]
    return NextResponse.json({ current_week_miles:current.miles,runs_completed:current.runs,planned_runs:plannedRuns,consistency_streak:streak,
      weekly_trend:weeklyTrend.map(({ runs:_runs,...week }) => week) })
  } catch (error) {
    if (error instanceof MissingFitnessSourceError) return NextResponse.json({ error:error.message,code:'source_required' },{ status:409 })
    console.error('Mobile progress read failed',error)
    return NextResponse.json({ error:'Failed to read canonical progress' },{ status:500 })
  }
}
