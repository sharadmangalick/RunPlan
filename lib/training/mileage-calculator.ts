import type { Activity } from '@/lib/platforms/interface'
import { addCalendarDays, calendarWeekStart, localDate, DEFAULT_TIME_ZONE } from '@/lib/dates'

export interface WeeklyMileageSummary {
  calculatedMileage: number
  weeksAnalyzed: number
  totalRunCount: number
  confidence: 'high' | 'medium' | 'low'
}

export interface BaselineUpdate {
  newBaseline: number
  previousBaseline: number
  actualRecentAverage: number
  changePercent: number
  weeksAnalyzed: number
  reasoning: string
}

export interface MileageWindow {
  completeDates?: readonly string[]
  timeZone?: string
  now?: Date
}

function coveredWeeks(activities: Activity[], options: MileageWindow) {
  const timeZone = options.timeZone || DEFAULT_TIME_ZONE
  const currentMonday = calendarWeekStart(localDate(options.now || new Date(), timeZone))
  const covered = new Set(options.completeDates || [])
  const weeks = []
  for (let offset = -28; offset < 0; offset += 7) {
    const monday = addCalendarDays(currentMonday, offset)
    if (!Array.from({ length: 7 }, (_, i) => addCalendarDays(monday, i)).every(day => covered.has(day))) continue
    const inWeek = activities.filter(a => calendarWeekStart(localDate(a.date, timeZone)) === monday)
    const runs = inWeek.filter(a => a.type === 'run')
    weeks.push({ monday, miles: runs.reduce((sum, a) => sum + a.distance_miles, 0), runs: runs.length,
      crossTrainingMinutes: inWeek.filter(a => ['bike','swim','hike','walk'].includes(a.type)).reduce((sum, a) => sum + a.duration_minutes, 0) })
  }
  return weeks
}

export function calculateWeeklyMileage(activities: Activity[], options: MileageWindow = {}): WeeklyMileageSummary {
  const weeks = coveredWeeks(activities, options)
  const totalRunCount = weeks.reduce((sum, w) => sum + w.runs, 0)
  return {
    calculatedMileage: weeks.length ? Math.round(weeks.reduce((sum, w) => sum + w.miles, 0) / weeks.length) : 0,
    weeksAnalyzed: weeks.length, totalRunCount,
    confidence: weeks.length >= 4 ? 'high' : weeks.length >= 2 ? 'medium' : 'low',
  }
}

export function calculateUpdatedBaseline(activities: Activity[], currentBaseline: number, options: MileageWindow = {}): BaselineUpdate {
  const weeks = coveredWeeks(activities, options)
  const base = { previousBaseline: currentBaseline, weeksAnalyzed: weeks.length }
  if (weeks.length < 2) return { ...base, newBaseline: currentBaseline, actualRecentAverage: weeks[0]?.miles || 0, changePercent: 0,
    reasoning: `Only ${weeks.length} fully covered calendar weeks; keeping the baseline until at least two are available. Missing sync coverage is not inactivity.` }
  const weights = weeks.length === 4 ? [1,1,2,2] : weeks.map(() => 1)
  const average = weeks.reduce((sum, w, i) => sum + w.miles * weights[i], 0) / weights.reduce((sum, weight) => sum + weight, 0)
  const crossTrainingPerWeek = weeks.reduce((sum, w) => sum + w.crossTrainingMinutes, 0) / weeks.length
  const reduction = crossTrainingPerWeek >= 120 ? 15 : 25
  const minimum = currentBaseline * (1 - reduction / 100)
  const maximum = currentBaseline > 0 ? currentBaseline * 1.10 : average
  const newBaseline = Math.max(Math.min(5,currentBaseline), Math.round(Math.max(minimum, Math.min(maximum, average))))
  let reasoning = `Based on ${weeks.length} fully covered weeks, including observed zero-running weeks (average ${average.toFixed(1)} mi/week).`
  if (average < minimum) reasoning += ` Reduction capped at ${reduction}%${reduction === 15 ? ' because cross-training averages at least two hours per week' : ''}.`
  if (average > maximum) reasoning += ' Increase capped at 10%.'
  return { ...base, newBaseline, actualRecentAverage: Math.round(average * 10) / 10,
    changePercent: currentBaseline > 0 ? Math.round((newBaseline - currentBaseline) / currentBaseline * 100) : 0, reasoning }
}
