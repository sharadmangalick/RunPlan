/**
 * Training Plan Generator
 *
 * Orchestrates weekly training plan generation based on user goals and health metrics.
 * Delegates to specialized modules for plan types, coaching, and run variation.
 */

import type { AnalysisResults } from './analyzer'
import type { TrainingConfig } from '../database.types'
import type { DistanceUnit } from '../platforms/interface'
import type { AdaptationResult } from './adaptations'
import { applyStructureChanges, applyLongRunAdjustment } from './adaptations'
import { calculateRunCountVariation } from './run-variation'
import { computePaceZones, convertPace } from './pace-utils'
import { capLongRun } from './mileage-utils'
import { generateCoachingNotes, generateRecoveryRecommendations } from './coaching'
import { generateRecoveryPlan } from './plans/recovery'
import { generateTaperPlan } from './plans/taper'
import { generateRaceWeekPlan } from './plans/race-week'
import { generateFrequencyAwarePlan } from './plans/frequency-aware'
import { RACE_DISTANCES, PHASE_MULTIPLIERS, INTENSITY_MULTIPLIERS, LONG_RUN_PCT, RACE_NAMES } from './constants'
import { localDate, calendarWeekStart } from '@/lib/dates'

export interface WeekProjection {
  weekNumber: number
  weekStartDate: string
  weeksUntilRace: number
  phase: string
  projectedMileage: number
  longRunMiles: number
  isCurrentWeek: boolean
}

export interface DayPlan {
  day: string
  workout_type: 'rest' | 'easy' | 'tempo' | 'long_run' | 'intervals' | 'race'
  title: string
  distance_miles: number | null
  description: string
  notes: string | null
}

export interface TrainingPlan {
  week_summary: {
    total_miles: number
    training_phase: string
    goal_type: string
    focus: string
  }
  daily_plan: DayPlan[]
  coaching_notes: string[]
  recovery_recommendations: string[]
}

/**
 * Determine training phase based on weeks until race
 * @param taperWeeks configurable taper length (1-3 weeks, default 3)
 */
export function getTrainingPhase(weeksUntilRace: number | null, taperWeeks: number = 3): string {
  if (weeksUntilRace === null) return 'maintenance'
  if (weeksUntilRace > 12) return 'base'
  if (weeksUntilRace > 3 + taperWeeks) return 'build'
  if (weeksUntilRace > taperWeeks) return 'peak'
  if (weeksUntilRace > 0) return 'taper'
  return 'race_week'
}

/**
 * Calculate weeks until race
 */
function calculateWeeksUntilRace(goalDate: string | null, todayDate = localDate(new Date())): number | null {
  if (!goalDate) return null
  const today = new Date(`${todayDate}T00:00:00Z`)
  const race = new Date(goalDate)
  const diffTime = race.getTime() - today.getTime()
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24))
  return Math.max(0, Math.floor(diffDays / 7))
}

/**
 * Calculate target pace from goal time and distance
 */
function getTargetPace(goalTimeMinutes: number | null, goalType: string, customDistance: number | null): string {
  if (!goalTimeMinutes) return '9:00'

  const distance = (goalType === 'custom' || goalType === 'ultra') && customDistance
    ? customDistance
    : RACE_DISTANCES[goalType] || 26.2

  const pacePerMile = goalTimeMinutes / distance
  const mins = Math.floor(pacePerMile)
  const secs = Math.round((pacePerMile - mins) * 60)

  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/**
 * Calculate recovery adjustment based on analysis results
 * Includes RPE analysis when available (backwards compatible)
 */
export function calculateRecoveryAdjustment(analysis: AnalysisResults): number {
  let concerns = 0

  // Existing concerns (unchanged for backwards compatibility)
  if (analysis.resting_hr.available && analysis.resting_hr.status === 'concern') concerns++
  if (analysis.body_battery.available && analysis.body_battery.status === 'concern') concerns++
  if (analysis.sleep.available && analysis.sleep.status === 'concern') concerns++

  // RPE-based concerns (only if RPE data exists)
  if (analysis.rpe?.available) {
    if (analysis.rpe.trend === 'rising') concerns++
    if ((analysis.rpe.fatigue_indicators ?? 0) >= 2) concerns++
  }

  if (concerns >= 4) return 0.75
  if (concerns >= 3) return 0.80
  if (concerns >= 2) return 0.85
  if (concerns === 1) return 0.90
  return 1.0
}

/**
 * Generate daily training plan — dispatches to specialized generators
 */
function generateDailyPlan(
  weeklyMiles: number,
  longRunMiles: number,
  longRunDay: string,
  phase: string,
  targetPace: string,
  goalType: string,
  raceDistance: number,
  unit: DistanceUnit = 'mi',
  userRaceName?: string | null,
  runsPerWeek?: number | null
): DayPlan[] {
  const { easyPace, tempoPace, displayTargetPace, unitLabel } = computePaceZones(targetPace, unit)

  // Recovery phase: easy runs only, extra rest days, no speed work
  if (phase === 'recovery') {
    return generateRecoveryPlan(weeklyMiles, longRunMiles, longRunDay, easyPace, unitLabel)
  }

  // Taper and race-week use specialized generators (check before frequency-aware)
  if (phase === 'race_week') {
    return generateRaceWeekPlan(goalType, raceDistance, easyPace, unitLabel, userRaceName)
  }

  const remainingMiles = weeklyMiles - longRunMiles

  if (phase === 'taper') {
    return generateTaperPlan(remainingMiles, longRunMiles, longRunDay, easyPace, tempoPace, displayTargetPace, unitLabel)
  }

  // Frequency-aware plan generation (effectiveRunsPerWeek is always 2-7)
  return generateFrequencyAwarePlan(
    weeklyMiles, longRunMiles, longRunDay, phase, easyPace, tempoPace,
    displayTargetPace, unitLabel, runsPerWeek || 4, unit
  )
}

/**
 * Generate training plan from user config and analysis
 */
export function generateTrainingPlan(
  config: TrainingConfig,
  analysis: AnalysisResults,
  distanceUnit: DistanceUnit = 'mi',
  adaptations?: AdaptationResult,
  calendar: { today:string; weekStart:string } = { today:localDate(new Date()),weekStart:calendarWeekStart(localDate(new Date())) },
): TrainingPlan {
  const weeksToRace = calculateWeeksUntilRace(config.goal_date,calendar.today)
  const taperWeeks = config.taper_weeks ?? 3
  const phase = config.goal_category === 'race'
    ? getTrainingPhase(weeksToRace, taperWeeks)
    : config.goal_type === 'maintain_fitness' ? 'maintenance'
    : config.goal_type === 'get_faster' ? 'peak'
    : config.goal_type === 'return_from_injury' ? 'recovery'
    : 'build'

  const baseMileage = config.current_weekly_mileage
  // Use adaptations multiplier if provided, otherwise fall back to legacy calculation
  const recoveryAdjustment = adaptations
    ? adaptations.mileageMultiplier
    : calculateRecoveryAdjustment(analysis)
  const phaseMultiplier = PHASE_MULTIPLIERS[phase] || 1.0
  const intensityMultiplier = INTENSITY_MULTIPLIERS[config.intensity_preference || 'normal'] || 1.0
  const longRunPct = LONG_RUN_PCT[phase] || 0.28

  let weeklyMiles = Math.round(baseMileage * phaseMultiplier * intensityMultiplier)

  // Apply recovery adjustment with a stability floor.
  // Limit single-week reductions to 15% max (multiplier >= 0.85) to prevent
  // jarring week-to-week swings. Only truly critical situations (4+ concerns
  // via legacy path) can drop below this floor.
  const stabilizedRecovery = Math.max(recoveryAdjustment, 0.85)
  if (stabilizedRecovery < 1.0) {
    weeklyMiles = Math.round(weeklyMiles * stabilizedRecovery)
  }

  // Safety cap for injury recovery: never exceed stated current mileage
  if (phase === 'recovery') {
    weeklyMiles = Math.min(weeklyMiles, baseMileage)
  }

  // Dynamic run count variation
  const baselineRuns = config.runs_per_week ?? 4
  const runVariation = calculateRunCountVariation(baselineRuns, phase, weeksToRace, recoveryAdjustment,calendar.weekStart)
  const effectiveRunsPerWeek = runVariation.adjustedRunsPerWeek

  // Adjust weekly miles ±5% to match the run count change (kept small for stability)
  if (runVariation.delta !== 0) {
    weeklyMiles = Math.round(weeklyMiles * (1 + runVariation.delta * 0.05))
  }

  let longRunMiles = capLongRun(
    Math.round(weeklyMiles * longRunPct),
    config.goal_type,
    config.custom_distance_miles
  )

  // Apply long run adjustment from adaptations
  if (adaptations?.longRunAdjustment) {
    longRunMiles = applyLongRunAdjustment(longRunMiles, adaptations.longRunAdjustment)
    longRunMiles = Math.max(longRunMiles, 3) // safety floor
  }

  const targetPace = getTargetPace(config.goal_time_minutes, config.goal_type, config.custom_distance_miles)
  const raceDistance = (config.goal_type === 'custom' || config.goal_type === 'ultra') && config.custom_distance_miles
    ? config.custom_distance_miles
    : RACE_DISTANCES[config.goal_type] || 26.2

  let dailyPlan = generateDailyPlan(
    weeklyMiles,
    longRunMiles,
    config.preferred_long_run_day,
    phase,
    targetPace,
    config.goal_type,
    raceDistance,
    distanceUnit,
    config.race_name,
    effectiveRunsPerWeek
  )

  // Apply structure changes from adaptations
  if (adaptations && adaptations.structureChanges.length > 0) {
    const { easyPace, unitLabel } = computePaceZones(targetPace, distanceUnit)
    dailyPlan = applyStructureChanges(dailyPlan, adaptations.structureChanges, easyPace, unitLabel)
  }

  const totalMiles = dailyPlan.reduce((sum, day) => sum + (day.distance_miles || 0), 0)

  // Coaching notes must reflect the finalized plan, not the planner's
  // intermediate intent. If an adaptation converted a run to rest after
  // run-variation added one, the notes need to match what the user sees.
  const actualRunDays = dailyPlan.filter(d => d.workout_type !== 'rest').length

  const coachingNotes = generateCoachingNotes(phase, weeksToRace, config.goal_type, recoveryAdjustment, config.race_name, actualRunDays)
  const recoveryRecommendations = generateRecoveryRecommendations(analysis, recoveryAdjustment)

  // Splice run count variation note only if the change persisted in the
  // finalized plan. Otherwise it contradicts the schedule the user reads.
  if (runVariation.delta !== 0 && runVariation.reason && actualRunDays === effectiveRunsPerWeek) {
    coachingNotes.splice(1, 0, runVariation.reason)
  }

  // Merge adaptation insights into coaching notes
  if (adaptations && adaptations.insights.length > 0) {
    const adaptationNotes = adaptations.insights
      .filter(i => i.severity === 'warning' || i.severity === 'positive')
      .map(i => i.message)
    coachingNotes.push(...adaptationNotes)
  }

  const displayRaceName = config.race_name || RACE_NAMES[config.goal_type] || 'race'

  let focus = ''
  if (phase === 'recovery') {
    focus = 'Injury recovery — conservative plan with easy runs only'
  } else if (recoveryAdjustment < 0.85) {
    focus = 'Recovery focus - reduced volume due to fatigue indicators'
  } else if (phase === 'base') {
    focus = 'Building aerobic foundation with easy miles'
  } else if (phase === 'build') {
    focus = 'Increasing volume and introducing quality workouts'
  } else if (phase === 'peak') {
    focus = `Peak training - highest volume week, ${weeksToRace} weeks to ${displayRaceName}`
  } else if (phase === 'taper') {
    focus = `Tapering - maintaining fitness while recovering for ${displayRaceName}`
  } else if (phase === 'race_week') {
    focus = `${displayRaceName} week - stay fresh and execute your race plan!`
  } else if (config.goal_type === 'get_faster') {
    focus = 'Speed-focused training with tempo and quality workouts'
  } else {
    focus = RACE_NAMES[config.goal_type] || 'General training'
  }

  return {
    week_summary: {
      total_miles: Math.round(totalMiles),
      training_phase: phase,
      goal_type: config.goal_type,
      focus,
    },
    daily_plan: dailyPlan,
    coaching_notes: coachingNotes,
    recovery_recommendations: recoveryRecommendations,
  }
}

/**
 * Get the Monday of the current week
 */
function getWeekStartDate(date: Date): Date {
  const d = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1) // Adjust when Sunday
  d.setDate(diff)
  d.setHours(0, 0, 0, 0)
  return d
}

/**
 * Generate full plan projection from now until race date
 * Uses deterministic calculation based on training config
 */
export function generatePlanProjection(config: TrainingConfig): WeekProjection[] {
  if (!config.goal_date) {
    return []
  }

  const raceDate = new Date(config.goal_date)
  const today = new Date()
  const currentWeekStart = getWeekStartDate(today)

  // Calculate total weeks from now until race
  const msPerWeek = 7 * 24 * 60 * 60 * 1000
  const totalWeeks = Math.ceil((raceDate.getTime() - currentWeekStart.getTime()) / msPerWeek)

  if (totalWeeks <= 0) {
    return []
  }

  const projections: WeekProjection[] = []
  const baseMileage = config.current_weekly_mileage
  const intensityMultiplier = INTENSITY_MULTIPLIERS[config.intensity_preference || 'normal'] || 1.0

  const taperWeeks = config.taper_weeks ?? 3

  for (let i = 0; i < totalWeeks; i++) {
    const weekStart = new Date(currentWeekStart)
    weekStart.setDate(weekStart.getDate() + (i * 7))

    const weeksUntilRace = totalWeeks - i - 1
    const phase = getTrainingPhase(weeksUntilRace, taperWeeks)
    const phaseMultiplier = PHASE_MULTIPLIERS[phase] || 1.0
    const longRunPct = LONG_RUN_PCT[phase] || 0.28

    const projectedMileage = Math.round(baseMileage * phaseMultiplier * intensityMultiplier)
    let longRunMiles = capLongRun(
      Math.round(projectedMileage * longRunPct),
      config.goal_type,
      config.custom_distance_miles
    )

    // Race week doesn't have a traditional long run
    if (phase === 'race_week') {
      longRunMiles = 0
    }

    projections.push({
      weekNumber: i + 1,
      weekStartDate: weekStart.toISOString().split('T')[0],
      weeksUntilRace,
      phase,
      projectedMileage,
      longRunMiles,
      isCurrentWeek: i === 0,
    })
  }

  return projections
}

/**
 * Calculate recovery concerns from analysis results
 */
export function getRecoveryConcerns(analysis: AnalysisResults): string[] {
  const concerns: string[] = []

  if (analysis.resting_hr.available && analysis.resting_hr.status === 'concern') {
    concerns.push('elevated_hr')
  }
  if (analysis.body_battery.available && analysis.body_battery.status === 'concern') {
    concerns.push('low_battery')
  }
  if (analysis.sleep.available && analysis.sleep.status === 'concern') {
    concerns.push('poor_sleep')
  }

  // RPE-based concerns (only if RPE data available)
  if (analysis.rpe?.available) {
    if (analysis.rpe.trend === 'rising') {
      concerns.push('rising_rpe')
    }
    if ((analysis.rpe.fatigue_indicators ?? 0) >= 2) {
      concerns.push('rpe_fatigue')
    }
  }

  return concerns
}
