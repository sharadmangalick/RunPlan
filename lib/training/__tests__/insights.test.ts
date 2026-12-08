/**
 * Training Insights Engine Tests
 */
import { describe, it, expect } from 'vitest'
import { generateTrainingInsights } from '../insights'
import type { InsightGeneratorInput } from '../insights'
import type { AllPlatformData, Activity } from '../../platforms/interface'
import type { AnalysisResults } from '../analyzer'
import type { TrainingPlan } from '../planner'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeActivity(overrides: Omit<Partial<Activity>, 'date'> & { date: string; distance_miles: number }): Activity {
  return {
    id: `activity-${overrides.date}`,
    name: 'Test activity',
    type: 'run',
    duration_minutes: overrides.distance_miles * 10,
    avg_hr: 145,
    max_hr: 170,
    avg_cadence: 170,
    elevation_gain_ft: 50,
    ...overrides,
    date: new Date(overrides.date),
  }
}

function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString().split('T')[0]
}

function makeBasePlatformData(activities: Activity[]): AllPlatformData {
  return {
    activities,
    sleep: [],
    heartRate: [],
    dailySummaries: [],
    vo2max: [],
  }
}

function makeBaseAnalysis(): AnalysisResults {
  return {
    overview: { total_days: 0, start_date: '', end_date: '', data_types: {} },
    resting_hr: { available: false, current: 0, baseline: 0, change: 0, trend: 'stable' },
    body_battery: { available: false, current_wake: 0, avg_recharge: 0 },
    vo2max: { available: false },
    sleep: { available: false },
    sedentary: { available: false, avg_hours: 0 },
    stress: { available: false },
    steps: { available: false, avg: 0 },
    rpe: { available: false },
    day_of_week: { available: false },
    recommendations: [],
  }
}

function makeBaseInput(overrides: Partial<InsightGeneratorInput> = {}): InsightGeneratorInput {
  return {
    platformData: makeBasePlatformData([]),
    analysis: makeBaseAnalysis(),
    priorWeekPlan: null,
    platform: 'garmin',
    unit: 'mi',
    ...overrides,
  }
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('generateTrainingInsights', () => {
  it('returns empty array when no meaningful data', () => {
    const result = generateTrainingInsights(makeBaseInput())
    expect(result).toEqual([])
  })

  it('caps output at 4 insights max', () => {
    // Create lots of data that triggers many generators
    const activities: Activity[] = []
    for (let w = 0; w < 8; w++) {
      for (let d = 0; d < 4; d++) {
        activities.push(makeActivity({
          date: daysAgo(w * 7 + d),
          distance_miles: 4 + w * 0.5,
          duration_minutes: (4 + w * 0.5) * 9.5,
        }))
      }
      // Add cross-training
      activities.push(makeActivity({
        date: daysAgo(w * 7 + 5),
        distance_miles: 10,
        duration_minutes: 45,
        type: 'bike',
      }))
    }

    const input = makeBaseInput({
      platformData: makeBasePlatformData(activities),
      analysis: {
        ...makeBaseAnalysis(),
        resting_hr: { available: true, current: 55, baseline: 60, change: -5, trend: 'improving' },
        body_battery: { available: true, current_wake: 80, avg_recharge: 45 },
        sleep: { available: true, avg_hours: 7.8, under_6h_pct: 5 },
      },
      priorWeekPlan: {
        daily_plan: [
          { day: 'Monday', title: 'Easy Run', workout_type: 'easy', distance_miles: 4, description: '', notes: '' },
          { day: 'Wednesday', title: 'Tempo', workout_type: 'tempo', distance_miles: 5, description: '', notes: '' },
          { day: 'Saturday', title: 'Long Run', workout_type: 'long_run', distance_miles: 8, description: '', notes: '' },
          { day: 'Tuesday', title: 'Rest', workout_type: 'rest', distance_miles: 0, description: '', notes: '' },
        ],
        week_summary: { total_miles: 17, training_phase: 'build', goal_type: 'marathon', focus: 'Build fitness' },
        coaching_notes: [],
        recovery_recommendations: [],
      },
    })

    const result = generateTrainingInsights(input)
    expect(result.length).toBeLessThanOrEqual(4)
  })

  describe('pace trend', () => {
    it('detects pace improvement', () => {
      const activities: Activity[] = []
      // Older runs (3-4 weeks ago) — slower pace (10 min/mi)
      for (let d = 0; d < 4; d++) {
        activities.push(makeActivity({
          date: daysAgo(21 + d),
          distance_miles: 4,
          duration_minutes: 40,
        }))
      }
      // Recent runs (0-2 weeks ago) — faster pace (9 min/mi)
      for (let d = 0; d < 4; d++) {
        activities.push(makeActivity({
          date: daysAgo(d + 1),
          distance_miles: 4,
          duration_minutes: 36,
        }))
      }

      const input = makeBaseInput({ platformData: makeBasePlatformData(activities) })
      const result = generateTrainingInsights(input)
      const paceInsight = result.find(i => i.category === 'pace')
      expect(paceInsight).toBeDefined()
      expect(paceInsight!.tone).toBe('kudos')
      expect(paceInsight!.title).toBe('Pace Improving')
    })
  })

  describe('consistency streak', () => {
    it('detects 5+ week streak', () => {
      const activities: Activity[] = []
      // Place 2+ runs per week aligned with Monday-based week boundaries
      const today = new Date()
      const dayOfWeek = today.getDay()
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
      const thisMonday = new Date(today)
      thisMonday.setDate(today.getDate() + mondayOffset)

      for (let w = 0; w < 6; w++) {
        const weekStart = new Date(thisMonday)
        weekStart.setDate(thisMonday.getDate() - w * 7)
        const run1 = new Date(weekStart)
        run1.setDate(weekStart.getDate() + 1) // Tuesday
        const run2 = new Date(weekStart)
        run2.setDate(weekStart.getDate() + 3) // Thursday
        activities.push(makeActivity({ date: run1.toISOString().split('T')[0], distance_miles: 3 }))
        activities.push(makeActivity({ date: run2.toISOString().split('T')[0], distance_miles: 4 }))
      }

      const input = makeBaseInput({ platformData: makeBasePlatformData(activities) })
      const result = generateTrainingInsights(input)
      const streakInsight = result.find(i => i.category === 'consistency')
      expect(streakInsight).toBeDefined()
      expect(streakInsight!.tone).toBe('kudos')
    })

    it('requires at least 3 weeks', () => {
      const activities: Activity[] = []
      for (let w = 0; w < 2; w++) {
        activities.push(makeActivity({ date: daysAgo(w * 7), distance_miles: 3 }))
        activities.push(makeActivity({ date: daysAgo(w * 7 + 2), distance_miles: 4 }))
      }

      const input = makeBaseInput({ platformData: makeBasePlatformData(activities) })
      const result = generateTrainingInsights(input)
      const streakInsight = result.find(i => i.category === 'consistency')
      expect(streakInsight).toBeUndefined()
    })
  })

  describe('compliance', () => {
    // Helper to get dates within last week (Monday-Sunday)
    function lastWeekDate(dayOffset: number): string {
      const today = new Date()
      const dayOfWeek = today.getDay()
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
      const thisMonday = new Date(today)
      thisMonday.setDate(today.getDate() + mondayOffset)
      const lastMonday = new Date(thisMonday)
      lastMonday.setDate(thisMonday.getDate() - 7)
      const target = new Date(lastMonday)
      target.setDate(lastMonday.getDate() + dayOffset)
      return target.toISOString().split('T')[0]
    }

    it('returns kudos for 100% completion', () => {
      const priorWeekPlan: TrainingPlan = {
        daily_plan: [
          { day: 'Monday', title: 'Easy Run', workout_type: 'easy', distance_miles: 4, description: '', notes: '' },
          { day: 'Wednesday', title: 'Tempo', workout_type: 'tempo', distance_miles: 5, description: '', notes: '' },
          { day: 'Saturday', title: 'Long Run', workout_type: 'long_run', distance_miles: 8, description: '', notes: '' },
          { day: 'Tuesday', title: 'Rest', workout_type: 'rest', distance_miles: 0, description: '', notes: '' },
        ],
        week_summary: { total_miles: 17, training_phase: 'build', goal_type: 'marathon', focus: 'Build fitness' },
        coaching_notes: [],
        recovery_recommendations: [],
      }

      // 3 runs last week matching planned distances
      const activities: Activity[] = [
        makeActivity({ date: lastWeekDate(0), distance_miles: 4 }),
        makeActivity({ date: lastWeekDate(2), distance_miles: 5 }),
        makeActivity({ date: lastWeekDate(5), distance_miles: 8 }),
      ]

      const input = makeBaseInput({
        platformData: makeBasePlatformData(activities),
        priorWeekPlan,
      })
      const result = generateTrainingInsights(input)
      const compliance = result.find(i => i.category === 'compliance')
      expect(compliance).toBeDefined()
      // Long run hit fires first as kudos, OR general compliance fires as kudos
      expect(compliance!.tone).toBe('kudos')
    })

    it('returns null when no prior plan', () => {
      const activities = [makeActivity({ date: lastWeekDate(0), distance_miles: 4 })]
      const input = makeBaseInput({
        platformData: makeBasePlatformData(activities),
        priorWeekPlan: null,
      })
      const result = generateTrainingInsights(input)
      const compliance = result.find(i => i.category === 'compliance')
      expect(compliance).toBeUndefined()
    })

    it('warns on over-training', () => {
      const priorWeekPlan: TrainingPlan = {
        daily_plan: [
          { day: 'Monday', title: 'Easy Run', workout_type: 'easy', distance_miles: 4, description: '', notes: '' },
          { day: 'Wednesday', title: 'Tempo', workout_type: 'tempo', distance_miles: 5, description: '', notes: '' },
          { day: 'Saturday', title: 'Long Run', workout_type: 'long_run', distance_miles: 8, description: '', notes: '' },
        ],
        week_summary: { total_miles: 17, training_phase: 'build', goal_type: 'marathon', focus: 'Build fitness' },
        coaching_notes: [],
        recovery_recommendations: [],
      }

      // Way over planned: 35 mi vs 17 mi planned (>30% over AND >5 mi over)
      const activities: Activity[] = [
        makeActivity({ date: lastWeekDate(0), distance_miles: 8 }),
        makeActivity({ date: lastWeekDate(1), distance_miles: 7 }),
        makeActivity({ date: lastWeekDate(2), distance_miles: 6 }),
        makeActivity({ date: lastWeekDate(4), distance_miles: 6 }),
        makeActivity({ date: lastWeekDate(5), distance_miles: 8 }),
      ]

      const input = makeBaseInput({
        platformData: makeBasePlatformData(activities),
        priorWeekPlan,
      })
      const result = generateTrainingInsights(input)
      const compliance = result.find(i => i.category === 'compliance')
      expect(compliance).toBeDefined()
      expect(compliance!.tone).toBe('warning')
    })
  })

  describe('Garmin-only insights', () => {
    it('detects RHR improvement', () => {
      const input = makeBaseInput({
        analysis: {
          ...makeBaseAnalysis(),
          resting_hr: { available: true, current: 55, baseline: 60, change: -5, trend: 'improving' },
        },
        platform: 'garmin',
      })
      const result = generateTrainingInsights(input)
      const rhr = result.find(i => i.category === 'physiology')
      expect(rhr).toBeDefined()
      expect(rhr!.tone).toBe('kudos')
      expect(rhr!.message).toContain('dropped')
    })

    it('skips Garmin-specific insights for Apple Health users', () => {
      const input = makeBaseInput({
        analysis: {
          ...makeBaseAnalysis(),
          resting_hr: { available: true, current: 55, baseline: 60, change: -5, trend: 'improving' },
        },
        platform: 'apple_health',
      })
      const result = generateTrainingInsights(input)
      const rhr = result.find(i => i.category === 'physiology')
      expect(rhr).toBeUndefined()
    })

    it('flags sleep opportunity', () => {
      const input = makeBaseInput({
        analysis: {
          ...makeBaseAnalysis(),
          sleep: { available: true, avg_hours: 5.8, under_6h_pct: 40 },
        },
        platform: 'garmin',
      })
      const result = generateTrainingInsights(input)
      const sleep = result.find(i => i.title === 'Sleep Opportunity')
      expect(sleep).toBeDefined()
      expect(sleep!.tone).toBe('guidance')
    })
  })

  describe('prioritization', () => {
    it('puts compliance insights first', () => {
      const activities: Activity[] = []
      // Create enough data for multiple insights
      for (let w = 0; w < 6; w++) {
        activities.push(makeActivity({ date: daysAgo(w * 7), distance_miles: 3 }))
        activities.push(makeActivity({ date: daysAgo(w * 7 + 2), distance_miles: 4 }))
      }

      const priorWeekPlan: TrainingPlan = {
        daily_plan: [
          { day: 'Monday', title: 'Easy Run', workout_type: 'easy', distance_miles: 3, description: '', notes: '' },
          { day: 'Wednesday', title: 'Easy Run', workout_type: 'easy', distance_miles: 4, description: '', notes: '' },
        ],
        week_summary: { total_miles: 7, training_phase: 'base', goal_type: 'marathon', focus: 'Build consistency' },
        coaching_notes: [],
        recovery_recommendations: [],
      }

      const input = makeBaseInput({
        platformData: makeBasePlatformData(activities),
        priorWeekPlan,
      })
      const result = generateTrainingInsights(input)
      if (result.length > 0 && result.find(i => i.category === 'compliance')) {
        expect(result[0].category).toBe('compliance')
      }
    })
  })
})
