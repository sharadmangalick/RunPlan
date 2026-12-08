import { describe,expect,it } from 'vitest'
import { describeDataFreshness,type SourceStatus,type DatasetSyncStatus,getUserSyncStatus } from '../freshness'
import { generateFreshnessHtml } from '@/lib/training/email/data-freshness'
import { createClient } from '@supabase/supabase-js'
import type { AllPlatformData } from '@/lib/platforms/interface'
const now = new Date('2026-12-08T17:00:00Z')
const empty = ():AllPlatformData => ({ activities:[],sleep:[],heartRate:[],dailySummaries:[],coverage:{ timeZone:'America/Los_Angeles',completeDates:[] } })
const source:SourceStatus = { last_delivery_at:now.toISOString(),last_ingested_at:null,pending:1,overdue:0,quarantined:0,reconnect_required:false }
describe('honest plan freshness',() => {
  it('does not let fresh sleep hide a failed workout pull in dashboard/mobile or email status',() => {
    const row:DatasetSyncStatus = { dataset:'activities',pull_status:'failed',last_attempt_at:now.toISOString(),last_success_at:null,upload_checked_through:null,pull_error:'forbidden',reconcile_cursor:null,reconcile_status:'pending',last_reconciled_at:null,reconcile_error:null,next_pull_at:now.toISOString(),next_reconcile_at:now.toISOString() }
    const data = empty();data.sleep = [{ date:'2026-12-07',total_sleep_hours:8,deep_sleep_hours:1,rem_sleep_hours:2,light_sleep_hours:5,awake_hours:0 }]
    const result = describeDataFreshness(data,now,null,{ job:null,datasets:[row,{ ...row,dataset:'sleep',pull_status:'pulled',pull_error:null,last_success_at:now.toISOString() }] })
    expect(result.status).toBe('attention')
    expect(result.sync?.datasets.map(item => item.latestMeasurement)).toEqual([null,'2026-12-07'])
    const email = generateFreshnessHtml(result)
    expect(email).toContain('Workouts:</strong> Pull failed')
    expect(email).toContain('Sleep:</strong> Pull checked')
    expect(email).toContain('not complete workout calendar days')
  })
  it('rejects malformed or duplicate dataset status instead of reporting healthy defaults',async () => {
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch:async () => new Response('{"job":null,"datasets":[{}]}') } })
    await expect(getUserSyncStatus(db,'user')).rejects.toThrow('Invalid per-dataset sync status')
  })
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
