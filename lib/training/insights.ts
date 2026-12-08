/**
 * Training Insights Engine
 *
 * Generates personalized training insights by analyzing activity patterns,
 * health metrics, and plan compliance. Each insight has a threshold — it only
 * fires when the data is meaningful enough to be actionable.
 *
 * Designed for graceful degradation:
 * - Tier 1 (activity insights): works for Garmin and Apple Health users
 * - Tier 1.5 (compliance): requires prior week's plan from plan_history
 * - Tier 2 (recovery/physiology): Garmin-only (needs health data)
 */

import type { AllPlatformData, Activity, DistanceUnit } from '../platforms/interface'
import type { AnalysisResults } from './analyzer'
import type { TrainingPlan, DayPlan } from './planner'
import { displayDistance } from '../platforms/interface'

// ─── Types ───────────────────────────────────────────────────────────────────

export type InsightCategory =
  | 'pace'
  | 'volume'
  | 'consistency'
  | 'long_run'
  | 'cross_training'
  | 'compliance'
  | 'recovery'
  | 'physiology'

export type InsightTone = 'kudos' | 'neutral' | 'guidance' | 'warning'

export interface TrainingInsight {
  category: InsightCategory
  tone: InsightTone
  emoji: string
  title: string
  message: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getRunsFromActivities(activities: Activity[]): Activity[] {
  return activities.filter(a => a.type === 'run')
}

function getWeekBoundary(weeksAgo: number, today: Date = new Date()): { start: Date; end: Date } {
  const day = today.getDay()
  const mondayOffset = day === 0 ? -6 : 1 - day
  const thisMonday = new Date(today)
  thisMonday.setDate(today.getDate() + mondayOffset)
  thisMonday.setHours(0, 0, 0, 0)

  const start = new Date(thisMonday)
  start.setDate(thisMonday.getDate() - weeksAgo * 7)
  const end = new Date(start)
  end.setDate(start.getDate() + 7)

  return { start, end }
}

function activitiesInRange(activities: Activity[], start: Date, end: Date): Activity[] {
  return activities.filter(a => {
    const d = new Date(a.date)
    return d >= start && d < end
  })
}

function formatPaceMinutes(pace: number): string {
  const mins = Math.floor(pace)
  const secs = Math.round((pace - mins) * 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

// ─── Insight Generators ──────────────────────────────────────────────────────

/**
 * Pace Trend: Compare average easy pace over recent 2 weeks vs prior 2 weeks
 */
function computePaceTrend(activities: Activity[], unit: DistanceUnit): TrainingInsight | null {
  const runs = getRunsFromActivities(activities)
  if (runs.length < 4) return null

  const fourWeeksAgo = new Date()
  fourWeeksAgo.setDate(fourWeeksAgo.getDate() - 28)
  const twoWeeksAgo = new Date()
  twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14)

  const olderRuns = runs.filter(r => new Date(r.date) >= fourWeeksAgo && new Date(r.date) < twoWeeksAgo)
  const recentRuns = runs.filter(r => new Date(r.date) >= twoWeeksAgo)

  if (olderRuns.length < 2 || recentRuns.length < 2) return null

  const avgPace = (runList: Activity[]) => {
    const totalDist = runList.reduce((s, r) => s + r.distance_miles, 0)
    const totalTime = runList.reduce((s, r) => s + r.duration_minutes, 0)
    return totalDist > 0 ? totalTime / totalDist : 0
  }

  const olderPace = avgPace(olderRuns)
  const recentPace = avgPace(recentRuns)
  const diffSeconds = Math.round((olderPace - recentPace) * 60)

  if (Math.abs(diffSeconds) < 5) return null // Not meaningful

  const paceUnit = unit === 'km' ? '/km' : '/mi'
  // Convert min/mile to min/km if needed (1 mile = 1.60934 km)
  const conversionFactor = unit === 'km' ? 1 / 1.60934 : 1
  const recentDisplay = formatPaceMinutes(recentPace * conversionFactor)
  const olderDisplay = formatPaceMinutes(olderPace * conversionFactor)

  if (diffSeconds > 0) {
    return {
      category: 'pace',
      tone: 'kudos',
      emoji: '⚡',
      title: 'Pace Improving',
      message: `Your average easy pace improved from ${olderDisplay}${paceUnit} to ${recentDisplay}${paceUnit} over the last 4 weeks. The consistency is paying off!`,
    }
  } else {
    return {
      category: 'pace',
      tone: 'neutral',
      emoji: '📊',
      title: 'Pace Trend',
      message: `Your average easy pace shifted from ${olderDisplay}${paceUnit} to ${recentDisplay}${paceUnit} over the last 4 weeks. This is normal during volume-building phases.`,
    }
  }
}

/**
 * Volume Trend: This week vs 4-week average
 */
function computeVolumeTrend(activities: Activity[], unit: DistanceUnit): TrainingInsight | null {
  const runs = getRunsFromActivities(activities)

  const thisWeek = getWeekBoundary(0)
  const thisWeekRuns = activitiesInRange(runs, thisWeek.start, thisWeek.end)
  const thisWeekMiles = thisWeekRuns.reduce((s, r) => s + r.distance_miles, 0)

  // Get last 4 weeks average (excluding this week)
  let totalMiles = 0
  let weeksWithData = 0
  for (let w = 1; w <= 4; w++) {
    const { start, end } = getWeekBoundary(w)
    const weekRuns = activitiesInRange(runs, start, end)
    if (weekRuns.length > 0) {
      totalMiles += weekRuns.reduce((s, r) => s + r.distance_miles, 0)
      weeksWithData++
    }
  }

  if (weeksWithData < 2 || thisWeekMiles === 0) return null

  const avgMiles = totalMiles / weeksWithData
  if (avgMiles === 0) return null

  const pctChange = Math.round(((thisWeekMiles - avgMiles) / avgMiles) * 100)

  if (Math.abs(pctChange) < 10) return null // Not meaningful

  const distLabel = unit === 'km' ? 'km' : 'mi'
  const thisDisplay = displayDistance(thisWeekMiles, unit, 1)
  const avgDisplay = displayDistance(avgMiles, unit, 1)

  if (pctChange > 0) {
    if (pctChange > 30) {
      return {
        category: 'volume',
        tone: 'warning',
        emoji: '⚠️',
        title: 'Big Volume Jump',
        message: `You ran ${thisDisplay} ${distLabel} this week — ${pctChange}% more than your 4-week average (${avgDisplay} ${distLabel}). Watch for fatigue and consider extra recovery.`,
      }
    }
    return {
      category: 'volume',
      tone: 'kudos',
      emoji: '📈',
      title: 'Volume Up',
      message: `${thisDisplay} ${distLabel} this week — ${pctChange}% above your recent average. Good progression!`,
    }
  } else {
    return {
      category: 'volume',
      tone: 'neutral',
      emoji: '📉',
      title: 'Lower Volume Week',
      message: `${thisDisplay} ${distLabel} this week (${Math.abs(pctChange)}% below your average of ${avgDisplay}). Recovery weeks are valuable — your body adapts during rest.`,
    }
  }
}

/**
 * Consistency Streak: How many consecutive weeks with 2+ runs
 */
function computeConsistencyStreak(activities: Activity[]): TrainingInsight | null {
  const runs = getRunsFromActivities(activities)
  if (runs.length < 4) return null

  let streak = 0
  for (let w = 0; w < 12; w++) {
    const { start, end } = getWeekBoundary(w)
    const weekRuns = activitiesInRange(runs, start, end)
    if (weekRuns.length >= 2) {
      streak++
    } else {
      break
    }
  }

  if (streak < 3) return null // Not impressive enough

  if (streak >= 8) {
    return {
      category: 'consistency',
      tone: 'kudos',
      emoji: '🔥',
      title: 'Incredible Streak',
      message: `${streak} consecutive weeks of consistent running! This kind of consistency builds durable fitness that pays off for months.`,
    }
  } else if (streak >= 5) {
    return {
      category: 'consistency',
      tone: 'kudos',
      emoji: '💪',
      title: 'Strong Streak',
      message: `${streak} weeks running consistently — you've built real momentum. Keep showing up!`,
    }
  } else {
    return {
      category: 'consistency',
      tone: 'kudos',
      emoji: '✅',
      title: 'Building Consistency',
      message: `${streak} consecutive weeks of regular running. The habit is forming — keep it going!`,
    }
  }
}

/**
 * Long Run Progress: Compare longest run this month vs last month
 */
function computeLongRunProgress(activities: Activity[], unit: DistanceUnit): TrainingInsight | null {
  const runs = getRunsFromActivities(activities)
  if (runs.length < 3) return null

  const now = new Date()
  const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)

  const thisMonthRuns = runs.filter(r => new Date(r.date) >= thisMonthStart)
  const lastMonthRuns = runs.filter(r => new Date(r.date) >= lastMonthStart && new Date(r.date) < thisMonthStart)

  if (thisMonthRuns.length === 0 || lastMonthRuns.length === 0) return null

  const thisLongest = Math.max(...thisMonthRuns.map(r => r.distance_miles))
  const lastLongest = Math.max(...lastMonthRuns.map(r => r.distance_miles))

  if (thisLongest <= lastLongest || thisLongest - lastLongest < 0.5) return null

  const distLabel = unit === 'km' ? 'km' : 'mi'

  return {
    category: 'long_run',
    tone: 'kudos',
    emoji: '🏃',
    title: 'Long Run Growing',
    message: `Your longest run this month: ${displayDistance(thisLongest, unit, 1)} ${distLabel} (up from ${displayDistance(lastLongest, unit, 1)} ${distLabel} last month). Great endurance building!`,
  }
}

/**
 * Cross-Training Balance: Summarize non-run activities
 */
function computeCrossTrainingBalance(activities: Activity[]): TrainingInsight | null {
  const lastWeek = getWeekBoundary(1)
  const weekActivities = activitiesInRange(activities, lastWeek.start, lastWeek.end)

  if (weekActivities.length < 2) return null

  const types = weekActivities.reduce((acc, a) => {
    acc[a.type] = (acc[a.type] || 0) + 1
    return acc
  }, {} as Record<string, number>)

  const nonRunTypes = Object.entries(types).filter(([t]) => t !== 'run')
  if (nonRunTypes.length === 0) return null

  const runCount = types['run'] || 0
  const parts: string[] = []
  if (runCount > 0) parts.push(`${runCount} run${runCount > 1 ? 's' : ''}`)
  for (const [type, count] of nonRunTypes) {
    const label = type === 'bike' ? 'ride' : type === 'swim' ? 'swim' : type === 'strength' ? 'strength session' : type
    parts.push(`${count} ${label}${count > 1 ? 's' : ''}`)
  }

  return {
    category: 'cross_training',
    tone: 'kudos',
    emoji: '🎯',
    title: 'Well-Rounded Week',
    message: `Last week: ${parts.join(', ')}. Mixing activities builds total fitness and reduces injury risk.`,
  }
}

/**
 * Plan Compliance: Compare prior week's prescribed plan vs actual workouts
 */
function computeCompliance(
  activities: Activity[],
  priorWeekPlan: TrainingPlan | null,
  unit: DistanceUnit
): TrainingInsight | null {
  if (!priorWeekPlan) return null

  const lastWeek = getWeekBoundary(1)
  const weekRuns = getRunsFromActivities(activitiesInRange(activities, lastWeek.start, lastWeek.end))

  const plannedRuns = priorWeekPlan.daily_plan.filter(d => d.workout_type !== 'rest')
  const plannedRunCount = plannedRuns.length
  const actualRunCount = weekRuns.length
  const plannedMiles = plannedRuns.reduce((s, d) => s + (d.distance_miles || 0), 0)
  const actualMiles = weekRuns.reduce((s, r) => s + r.distance_miles, 0)

  if (plannedRunCount === 0) return null

  const completionPct = Math.round((actualRunCount / plannedRunCount) * 100)
  const distLabel = unit === 'km' ? 'km' : 'mi'

  // Check for over-training
  if (actualMiles > plannedMiles * 1.3 && actualMiles - plannedMiles > 5) {
    return {
      category: 'compliance',
      tone: 'warning',
      emoji: '⚠️',
      title: 'More Than Planned',
      message: `You ran ${displayDistance(actualMiles, unit, 1)} ${distLabel} last week vs ${displayDistance(plannedMiles, unit, 1)} planned. Extra volume without planned recovery can increase injury risk — listen to your body this week.`,
    }
  }

  // Check for long run hit
  const plannedLongRun = priorWeekPlan.daily_plan.find(d => d.workout_type === 'long_run')
  if (plannedLongRun && plannedLongRun.distance_miles) {
    const longestActual = weekRuns.length > 0 ? Math.max(...weekRuns.map(r => r.distance_miles)) : 0
    if (longestActual >= plannedLongRun.distance_miles * 0.9) {
      return {
        category: 'compliance',
        tone: 'kudos',
        emoji: '💪',
        title: 'Long Run: Nailed It',
        message: `You hit ${displayDistance(longestActual, unit, 1)} ${distLabel} on your long run (${displayDistance(plannedLongRun.distance_miles, unit, 1)} planned). That's the most important workout of the week — great execution!`,
      }
    }
  }

  // General compliance
  if (completionPct >= 90) {
    return {
      category: 'compliance',
      tone: 'kudos',
      emoji: '🎯',
      title: 'Plan On Point',
      message: `${actualRunCount} of ${plannedRunCount} planned workouts completed (${completionPct}%). Excellent adherence — consistency is your superpower.`,
    }
  } else if (completionPct >= 60) {
    return {
      category: 'compliance',
      tone: 'neutral',
      emoji: '📋',
      title: 'Solid Week',
      message: `${actualRunCount} of ${plannedRunCount} planned runs completed. Life happens — ${completionPct}% adherence still moves the needle.`,
    }
  } else if (completionPct > 0) {
    return {
      category: 'compliance',
      tone: 'guidance',
      emoji: '💡',
      title: 'Getting Back On Track',
      message: `${actualRunCount} of ${plannedRunCount} planned runs last week. Every run counts — even partial weeks build fitness. Can you protect 2-3 run slots this week?`,
    }
  } else {
    return {
      category: 'compliance',
      tone: 'guidance',
      emoji: '🤝',
      title: 'Fresh Start This Week',
      message: `No runs logged last week — that's okay. Rest weeks happen. This week's plan is ready when you are. Even one run is a win.`,
    }
  }
}

/**
 * RHR Trend: Resting heart rate improvement signals aerobic gains
 */
function computeRHRTrend(analysis: AnalysisResults): TrainingInsight | null {
  if (!analysis.resting_hr.available) return null
  if (!analysis.resting_hr.change) return null

  const change = analysis.resting_hr.change
  if (Math.abs(change) < 2) return null

  if (change < -2) {
    return {
      category: 'physiology',
      tone: 'kudos',
      emoji: '❤️',
      title: 'Heart Getting Stronger',
      message: `Resting HR dropped ${Math.abs(Math.round(change))} bpm (${analysis.resting_hr.baseline} → ${analysis.resting_hr.current}). Your cardiovascular system is adapting to training — real fitness gains.`,
    }
  } else {
    return {
      category: 'physiology',
      tone: 'guidance',
      emoji: '💓',
      title: 'RHR Elevated',
      message: `Resting HR is up ${Math.round(change)} bpm from baseline. This often signals accumulated fatigue, stress, or poor sleep. Prioritize recovery this week.`,
    }
  }
}

/**
 * Recovery Pattern: Body battery recharge quality
 */
function computeRecoveryPattern(analysis: AnalysisResults): TrainingInsight | null {
  if (!analysis.body_battery.available) return null
  if (!analysis.body_battery.current_wake) return null

  const currentWake = analysis.body_battery.current_wake
  const avgRecharge = analysis.body_battery.avg_recharge || 0

  if (currentWake >= 75 && avgRecharge >= 40) {
    return {
      category: 'recovery',
      tone: 'kudos',
      emoji: '🔋',
      title: 'Recovery On Point',
      message: `Body Battery averaging ${currentWake} on wake-up with ${avgRecharge}+ points of overnight recharge. Your recovery habits are supporting your training well.`,
    }
  } else if (currentWake < 50) {
    return {
      category: 'recovery',
      tone: 'guidance',
      emoji: '🪫',
      title: 'Recovery Struggling',
      message: `Body Battery only reaching ${currentWake} by morning — your body isn't fully recharging overnight. Consider earlier bedtime, less screen time, or lighter training this week.`,
    }
  }

  return null
}

/**
 * Sleep-performance correlation (simplified)
 */
function computeSleepInsight(analysis: AnalysisResults): TrainingInsight | null {
  if (!analysis.sleep.available) return null
  if (!analysis.sleep.avg_hours) return null

  const avgHours = analysis.sleep.avg_hours
  const under6Pct = analysis.sleep.under_6h_pct || 0

  if (avgHours >= 7.5) {
    return {
      category: 'recovery',
      tone: 'kudos',
      emoji: '😴',
      title: 'Sleep Champion',
      message: `Averaging ${avgHours.toFixed(1)} hours of sleep — this is one of the biggest performance advantages you can have. Keep it up!`,
    }
  } else if (avgHours < 6.5 || under6Pct > 30) {
    return {
      category: 'recovery',
      tone: 'guidance',
      emoji: '🌙',
      title: 'Sleep Opportunity',
      message: `Averaging ${avgHours.toFixed(1)} hours of sleep (${Math.round(under6Pct)}% of nights under 6h). Research shows 7-8 hours amplifies training adaptations by 20-30%. Even 30 extra minutes helps.`,
    }
  }

  return null
}

// ─── Main Entry Point ────────────────────────────────────────────────────────

export interface InsightGeneratorInput {
  platformData: AllPlatformData
  analysis: AnalysisResults
  priorWeekPlan: TrainingPlan | null
  platform: 'garmin' | 'apple_health' | null
  unit: DistanceUnit
}

/**
 * Generate training insights. Returns up to 4 most relevant insights.
 * Prioritizes compliance and positive signals over warnings.
 */
export function generateTrainingInsights(input: InsightGeneratorInput): TrainingInsight[] {
  const { platformData, analysis, priorWeekPlan, platform, unit } = input
  const allInsights: TrainingInsight[] = []

  // Tier 1: Activity-based (all users)
  const paceTrend = computePaceTrend(platformData.activities, unit)
  if (paceTrend) allInsights.push(paceTrend)

  const volumeTrend = computeVolumeTrend(platformData.activities, unit)
  if (volumeTrend) allInsights.push(volumeTrend)

  const consistency = computeConsistencyStreak(platformData.activities)
  if (consistency) allInsights.push(consistency)

  const longRun = computeLongRunProgress(platformData.activities, unit)
  if (longRun) allInsights.push(longRun)

  const crossTraining = computeCrossTrainingBalance(platformData.activities)
  if (crossTraining) allInsights.push(crossTraining)

  // Tier 1.5: Compliance (requires prior week plan)
  const compliance = computeCompliance(platformData.activities, priorWeekPlan, unit)
  if (compliance) allInsights.push(compliance)

  // Tier 2: Garmin-only (health metrics)
  if (platform === 'garmin') {
    const rhrTrend = computeRHRTrend(analysis)
    if (rhrTrend) allInsights.push(rhrTrend)

    const recoveryPattern = computeRecoveryPattern(analysis)
    if (recoveryPattern) allInsights.push(recoveryPattern)

    const sleepInsight = computeSleepInsight(analysis)
    if (sleepInsight) allInsights.push(sleepInsight)
  }

  // Prioritize: compliance first, then kudos, then neutral, then guidance/warnings
  const priorityOrder: InsightTone[] = ['kudos', 'neutral', 'guidance', 'warning']
  allInsights.sort((a, b) => {
    // Compliance always goes first
    if (a.category === 'compliance' && b.category !== 'compliance') return -1
    if (b.category === 'compliance' && a.category !== 'compliance') return 1
    return priorityOrder.indexOf(a.tone) - priorityOrder.indexOf(b.tone)
  })

  // Cap at 4 insights per email
  return allInsights.slice(0, 4)
}
