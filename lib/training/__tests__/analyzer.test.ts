import { describe, expect, it } from 'vitest'
import { analyzeTrainingData } from '../analyzer'
import type { AllPlatformData } from '../../platforms/interface'

describe('health metric chronology', () => {
  it('uses the newest readings as current even when the database returns newest first', () => {
    const data: AllPlatformData = { activities: [], sleep: [], heartRate: [], dailySummaries: [], vo2max: [] }
    for (let day = 28; day >= 1; day--) {
      const date = `2026-11-${String(day).padStart(2, '0')}`
      data.heartRate.push({ date, resting_hr: day > 14 ? 60 : 50 })
      data.dailySummaries.push({ date, steps: 1000, body_battery_high: day > 14 ? 80 : 60 })
      data.vo2max!.push({ date, vo2max: day > 14 ? 52 : 45 })
    }
    const result = analyzeTrainingData(data)
    expect(result.resting_hr).toMatchObject({ baseline: 50, current: 60, trend: 'rising' })
    expect(result.body_battery).toMatchObject({ baseline_wake: 60, current_wake: 80 })
    expect(result.vo2max).toMatchObject({ baseline: 45, current: 52 })
    expect(data.heartRate[0].date).toBe('2026-11-28')
  })
})
