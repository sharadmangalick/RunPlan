import { describe, it, expect } from 'vitest'
import { buildPriorWeekRecap, getPlanWeekMonday } from '../email/week-context'
import type { AllPlatformData, Activity } from '../../platforms/interface'

function activity(dateIso: string, type: Activity['type'] = 'run', distanceMiles = 5, durationMinutes = 45): Activity {
  return {
    id: `act-${dateIso}`,
    date: new Date(dateIso),
    type,
    name: 'test',
    distance_miles: distanceMiles,
    duration_minutes: durationMinutes,
  }
}

function platformData(activities: Activity[]): AllPlatformData {
  return { activities, sleep: [], heartRate: [], dailySummaries: [] }
}

describe('getPlanWeekMonday', () => {
  it('returns tomorrow when called on a Sunday', () => {
    const sun = new Date('2026-05-17T15:00:00')
    const m = getPlanWeekMonday(sun)
    expect(m.getDay()).toBe(1)
    expect(m.toDateString()).toBe(new Date('2026-05-18T00:00:00').toDateString())
  })

  it('returns today when called on a Monday', () => {
    const mon = new Date('2026-05-18T09:00:00')
    expect(getPlanWeekMonday(mon).toDateString()).toBe(new Date('2026-05-18T00:00:00').toDateString())
  })

  it('returns the current week Monday when called mid-week', () => {
    const wed = new Date('2026-05-20T12:00:00')
    expect(getPlanWeekMonday(wed).toDateString()).toBe(new Date('2026-05-18T00:00:00').toDateString())
  })
})

describe('buildPriorWeekRecap', () => {
  it('excludes workouts after the send-time cutoff and exposes that cutoff', () => {
    const sentAt = new Date('2026-12-06T14:00:00Z')
    const recap = buildPriorWeekRecap(platformData([
      activity('2026-12-05T16:00:00Z', 'run', 7, 71.5),
      activity('2026-12-06T21:00:00Z', 'bike', 0, 63),
    ]), sentAt)
    expect(recap!.totalWorkouts).toBe(1)
    expect(recap!.dataThrough).toContain('2:00 PM UTC')
  })

  it('covers Mon–Sun of the week immediately before the plan week', () => {
    // Email sent Sun 5/17 → plan week is Mon 5/18 – Sun 5/24
    // Prior week recap should be Mon 5/11 – Sun 5/17.
    const today = new Date('2026-05-17T20:00:00')
    const data = platformData([
      activity('2026-05-10T10:00:00', 'run', 4),  // Sun before — OUT (too early)
      activity('2026-05-11T10:00:00', 'run', 3),  // Mon — IN
      activity('2026-05-14T10:00:00', 'bike', 0, 60),  // Thu — IN
      activity('2026-05-17T10:00:00', 'run', 8),  // Sun — IN (same calendar day as send)
      activity('2026-05-18T10:00:00', 'run', 5),  // Mon (plan week) — OUT
    ])

    const recap = buildPriorWeekRecap(data, today)
    expect(recap).not.toBeNull()
    expect(recap!.runCount).toBe(2)
    expect(recap!.runMiles).toBe(11)
    expect(recap!.bikeCount).toBe(1)
    expect(recap!.totalWorkouts).toBe(3)
    expect(recap!.weekRange).toBe('May 11 – May 17')
  })

  it('returns null when no activities fall inside the Mon–Sun window', () => {
    // Activities only exist outside the prior week
    const today = new Date('2026-05-17T20:00:00')
    const data = platformData([
      activity('2026-05-09T10:00:00', 'run', 4),
      activity('2026-05-18T10:00:00', 'run', 5),
    ])
    expect(buildPriorWeekRecap(data, today)).toBeNull()
  })

  it('uses the same prior week (5/11–5/17) when called Mon 5/18', () => {
    const mon = new Date('2026-05-18T09:00:00')
    const data = platformData([activity('2026-05-13T10:00:00', 'run', 6)])
    const recap = buildPriorWeekRecap(data, mon)
    expect(recap!.weekRange).toBe('May 11 – May 17')
  })
})
