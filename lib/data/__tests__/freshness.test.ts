import { describe,expect,it } from 'vitest'
import { describeDataFreshness,type SourceStatus } from '../freshness'
import type { AllPlatformData } from '@/lib/platforms/interface'
const now = new Date('2026-12-08T17:00:00Z')
const empty = ():AllPlatformData => ({ activities:[],sleep:[],heartRate:[],dailySummaries:[],coverage:{ timeZone:'America/Los_Angeles',completeDates:[] } })
const source:SourceStatus = { last_delivery_at:now.toISOString(),last_ingested_at:null,pending:1,overdue:0,quarantined:0,reconnect_required:false }
describe('honest plan freshness',() => {
  it('does not present an estimated-only heart-rate value as a current daily measurement',() => {
    const data = empty();data.heartRate = [{ date:'2026-12-08',resting_hr:60,resting_hr_estimated:true }]
    expect(describeDataFreshness(data,now)).toMatchObject({ status:'stale',latestDailyDate:null })
  })
  it('does not equate fresh upload arrival with successfully imported measurements',() => {
    const result = describeDataFreshness(empty(),now,source)
    expect(result.status).toBe('processing')
    expect(result.latestDailyDate).toBeNull()
    expect(result.message).toContain('only measurements already imported')
  })
  it('does not call an inactive runner stale when measured daily data and complete-day coverage are current',() => {
    const data = empty()
    data.dailySummaries = [{ date:'2026-12-07',steps:0 }]
    data.coverage!.completeDates = Array.from({ length:7 },(_,index) => `2026-12-${String(index+1).padStart(2,'0')}`)
    expect(describeDataFreshness(data,now)).toMatchObject({ status:'current',latestActivityAt:null,latestDailyDate:'2026-12-07',coverage:{ knownDays:7 } })
  })
  it('does not invent complete activity coverage from a few measurements or count duplicate/future coverage',() => {
    const data = empty();data.dailySummaries = [{ date:'2026-12-07',steps:100 }]
    data.coverage!.completeDates = ['2026-12-07','2026-12-07','2026-12-09']
    expect(describeDataFreshness(data,now)).toMatchObject({ status:'limited',coverage:{ knownDays:1 } })
  })
  it('makes stalled processing and quarantine explicit rather than showing a fresh feed',() => {
    expect(describeDataFreshness(empty(),now,{ ...source,overdue:1 }).status).toBe('attention')
    expect(describeDataFreshness(empty(),now,{ ...source,pending:0,quarantined:1 }).status).toBe('attention')
    expect(describeDataFreshness(empty(),now).status).toBe('stale')
  })
})
