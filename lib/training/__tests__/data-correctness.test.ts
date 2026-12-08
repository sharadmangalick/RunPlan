import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeTrainingData } from '../analyzer'
import { computeAdaptations } from '../adaptations'
import { normalizeWebhookDeliveries } from '@/lib/platforms/garmin/webhook-data'
import { buildHealthSnapshot, determineRecoveryStatus } from '../email/health-snapshot'
import { calculateUpdatedBaseline, calculateWeeklyMileage } from '../mileage-calculator'
import { isDataStale } from '../resync-emailer'
import { addCalendarDays, calendarWeekStart, isEmailDue, localDate, planWeekStart } from '@/lib/dates'
import type { Activity, AllPlatformData } from '@/lib/platforms/interface'

const empty = (): AllPlatformData => ({ activities:[],sleep:[],heartRate:[],dailySummaries:[] })
const run = (date: string, miles = 10, type: Activity['type'] = 'run', duration = 60): Activity => ({ id:date,date:new Date(`${date}T16:00:00Z`),type,name:type,distance_miles:miles,duration_minutes:duration })
const window = { now:new Date('2026-12-07T16:00:00Z'),timeZone:'America/Los_Angeles',completeDates:Array.from({ length:28 },(_,day) => addCalendarDays('2026-11-09',day)) }

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T16:00:00Z')) })
afterEach(() => { vi.useRealTimers() })

describe('honest health freshness', () => {
  it('uses Garmin-reported daily resting HR for adaptation rather than marking it incomplete',() => {
    const data = normalizeWebhookDeliveries([{ webhook_type:'daily_summary',created_at:'2026-12-07T15:00:00Z',payload:{ calendarDate:'2026-12-07',restingHeartRateInBeatsPerMinute:52 } }])
    const analysis = analyzeTrainingData(data)
    expect(analysis.resting_hr).toMatchObject({ available:true,freshness:'fresh',current:52 })
    const adaptations = computeAdaptations(analysis,data,'build',null,null)
    expect(adaptations.rulesSkipped).not.toContain('rule_1_rhr_elevated')
    expect(adaptations.insights.find(row=>row.source === 'data_quality_notice')?.message).not.toContain('resting HR')
  })
  it('describes unavailable imports without claiming that the user did not wear their device',() => {
    const data = empty()
    data.heartRate = [{ date:'2026-12-07',resting_hr:60,resting_hr_estimated:true }]
    const adaptations = computeAdaptations(analyzeTrainingData(data),data,'build',null,null)
    const notice = adaptations.insights.find(row=>row.source === 'data_quality_notice')?.message
    expect(adaptations.rulesSkipped).toContain('rule_1_rhr_elevated')
    expect(notice).toContain('RunPlan cannot verify recent health data')
    expect(notice).not.toContain('Wear your device')
  })
  it('does not count estimated-only heart rate or future workouts as evidence of a current feed',() => {
    const data = empty()
    data.heartRate = [{ date:'2026-12-07',resting_hr:60,resting_hr_estimated:true }]
    data.activities = [run('2027-01-01')]
    expect(isDataStale(data)).toBe(true)
  })
  it('does not treat activity-only heart rate as a resting measurement or recovery input',() => {
    const data = empty()
    data.heartRate = [{ date:'2026-12-07',avg_hr:140,max_hr:165 }]
    expect(analyzeTrainingData(data).resting_hr).toMatchObject({ available:false,freshness:'missing' })
  })
  it('includes measured zeros without inventing steps for body-battery-only readings', () => {
    const data = empty()
    data.dailySummaries = [{ date:'2026-12-06',steps:0,stress_level:0 },{ date:'2026-12-07',body_battery_high:80 }]
    const analysis = analyzeTrainingData(data)
    expect(analysis.steps).toMatchObject({ available:true,avg:0,sample_count:1 })
    expect(analysis.stress).toMatchObject({ available:true,avg:0,weekly_avg:0 })
  })
  it('withholds stale and estimated recovery inputs while explaining estimates', () => {
    const data = empty()
    data.heartRate = [{ date:'2026-12-07',resting_hr:90,resting_hr_estimated:true }]
    data.sleep = [{ date:'2026-11-15',total_sleep_hours:4,deep_sleep_hours:0,light_sleep_hours:0,rem_sleep_hours:0,awake_hours:0 }]
    const analysis = analyzeTrainingData(data)
    expect(analysis.resting_hr).toMatchObject({ available:false,estimated:true,freshness:'fresh' })
    expect(analysis.sleep).toMatchObject({ available:false,freshness:'stale',latest_date:'2026-11-15' })
    expect(buildHealthSnapshot(analysis).some(metric => metric.metric === 'Sleep')).toBe(false)
    expect(buildHealthSnapshot(analysis)[0].detail).toContain('Estimated')
    expect(determineRecoveryStatus(analysis).message).toContain('Not enough recent')
  })
  it('uses recent sleep, not old poor nights, for current recovery advice', () => {
    const data = empty()
    for (let day = 0; day < 20; day++) data.sleep.push({ date:addCalendarDays('2026-11-10',day),total_sleep_hours:4,deep_sleep_hours:0,light_sleep_hours:0,rem_sleep_hours:0,awake_hours:0 })
    data.sleep.push({ date:'2026-12-07',total_sleep_hours:8,deep_sleep_hours:0,light_sleep_hours:0,rem_sleep_hours:0,awake_hours:0 })
    expect(analyzeTrainingData(data).sleep).toMatchObject({ available:true,avg_hours:8,under_6h_nights:0,status:'good' })
  })
  it('recognizes fresh wellness or verified inactivity despite no recent workouts', () => {
    const data = empty()
    data.dailySummaries = [{ date:'2026-12-07',steps:0 }]
    expect(isDataStale(data)).toBe(false)
    expect(isDataStale(empty())).toBe(true)
    expect(isDataStale({ ...empty(),coverage:{ timeZone:window.timeZone,completeDates:['2026-12-06'] } })).toBe(false)
  })
})

describe('coverage-aware mileage', () => {
  it('includes zero-running weeks and never equates missing coverage with inactivity', () => {
    const activities = [run('2026-11-10'),run('2026-11-17'),run('2026-11-24')]
    expect(calculateWeeklyMileage(activities,window)).toMatchObject({ calculatedMileage:8,weeksAnalyzed:4 })
    expect(calculateUpdatedBaseline(activities,20).newBaseline).toBe(20)
    expect(calculateUpdatedBaseline([],20,window)).toMatchObject({ newBaseline:15,weeksAnalyzed:4,actualRecentAverage:0 })
  })
  it('excludes incomplete weeks, the current week, and old workouts', () => {
    const partial = { ...window,completeDates:window.completeDates.filter(date => date !== '2026-11-30') }
    const result = calculateWeeklyMileage([run('2026-12-07',100),run('2026-11-01',100),run('2026-11-10')],partial)
    expect(result).toMatchObject({ weeksAnalyzed:3,totalRunCount:1,calculatedMileage:3 })
  })
  it('normalizes cross-training per covered week and reports the actual reduction cap', () => {
    const insufficient = [run('2026-11-10',0,'bike',120)]
    expect(calculateUpdatedBaseline(insufficient,20,window).newBaseline).toBe(15)
    const sufficient = ['2026-11-10','2026-11-17','2026-11-24','2026-12-01'].map(date => run(date,0,'bike',120))
    expect(calculateUpdatedBaseline(sufficient,20,window)).toMatchObject({ newBaseline:17 })
    expect(calculateUpdatedBaseline(sufficient,20,window).reasoning).toContain('15%')
  })
})

describe('user-zoned calendar windows', () => {
  it('keeps Sunday-night UTC activities in the correct local Monday-based week', () => {
    const now = new Date('2026-12-07T02:00:00Z')
    expect(localDate(now,window.timeZone)).toBe('2026-12-06')
    expect(calendarWeekStart(localDate(now,window.timeZone))).toBe('2026-11-30')
    expect(planWeekStart(now,window.timeZone)).toBe('2026-12-07')
    expect(planWeekStart(now,window.timeZone,false)).toBe('2026-11-30')
  })
  it('honors local send times across both DST transitions', () => {
    expect(isEmailDue('sunday','06:00:00',window.timeZone,new Date('2026-03-08T12:59:00Z'))).toBe(false)
    expect(isEmailDue('sunday','06:00:00',window.timeZone,new Date('2026-03-08T13:00:00Z'))).toBe(true)
    expect(isEmailDue('sunday','06:00:00',window.timeZone,new Date('2026-11-01T13:59:00Z'))).toBe(false)
    expect(isEmailDue('sunday','06:00:00',window.timeZone,new Date('2026-11-01T14:00:00Z'))).toBe(true)
  })
})
