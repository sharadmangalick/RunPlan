import { describe, expect, it } from 'vitest'
import { activityToCandidate, dailyDataToCandidates } from '../normalizers'

describe('canonical integer columns', () => {
  it('preserves measured activity zeros rather than inventing missing values',() => {
    expect(activityToCandidate({ id:'stationary',date:new Date(),type:'strength',name:'Strength',distance_miles:0,duration_minutes:10,calories:0,elevation_gain_ft:0,aerobic_training_effect:0,anaerobic_training_effect:0 },'garmin'))
      .toMatchObject({ distance_meters:0,active_calories:0,elevation_gain_meters:0,aerobic_training_effect:0,anaerobic_training_effect:0 })
  })
  it('accepts fractional Garmin cadence and floating-point minute conversions', () => {
    const activity = activityToCandidate({
      id: 'dec-5-run', date: new Date('2026-12-05T16:00:00Z'), type: 'run',
      name: 'Running', distance_miles: 7, duration_minutes: 71.5,
      avg_cadence: 172.0625, avg_hr: 142.6, max_hr: 165.2, perceived_exertion: 4.1,
    }, 'garmin')
    expect(activity).toMatchObject({ duration_seconds: 4290, avg_cadence: 172, avg_hr: 143, max_hr: 165, perceived_exertion: 4 })
    const fractional = activityToCandidate({
      id: 'run-2', date: new Date(), type: 'run', name: 'Run', distance_miles: 4, duration_minutes: 38.9833333333,
    }, 'garmin')
    expect(fractional.duration_seconds).toBe(2339)
    expect(fractional.avg_cadence).toBeNull()
  })

  it('rounds daily integer fields and preserves legitimate zeros', () => {
    const [day] = dailyDataToCandidates('garmin', [{
      date: '2026-12-05', total_sleep_hours: 7.123456, deep_sleep_hours: 1.123456,
      light_sleep_hours: 4, rem_sleep_hours: 2, awake_hours: 0, sleep_score: 80.4,
    }], [{ date: '2026-12-05', resting_hr: 50.2 }], [{
      date: '2026-12-05', steps: 0, stress_level: 0, active_minutes: 40.3,
    }])
    expect(day).toMatchObject({ total_sleep_seconds: 25644, deep_sleep_seconds: 4044, awake_seconds: 0, sleep_score: 80, resting_hr: 50, steps: 0, stress_level: 0, active_minutes: 40 })
  })
})
