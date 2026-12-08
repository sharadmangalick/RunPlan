import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { getTrainingContext } from '../context'

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T16:00:00Z')) })
afterEach(() => { vi.useRealTimers() })

describe('shared versioned weekly plan', () => {
  it('rejects retired-only accounts before loading or returning historical cached plans',async () => {
    const fetch = vi.fn(async (input:RequestInfo | URL) => {
      const url = new URL(String(input)),table = url.pathname.split('/').pop()
      if (['platform_connections','fitness_source_records'].includes(table || ''))
        return new Response(null,{ status:200,headers:{ 'content-range':'*/0' } })
      const data = table === 'fitness_data_state' ? { revision:1 }
        : table === 'training_configs' ? { user_id:'retired-user' }
        : { id:'retired-user',strava_retired_at:'2026-12-08T00:00:00Z' }
      return new Response(JSON.stringify(data),{ status:200 })
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    await expect(getTrainingContext(db,'retired-user')).rejects.toThrow('Strava integration has been retired')
    expect(fetch.mock.calls.some(([url]) => /plan_history|canonical_/.test(String(url)))).toBe(false)
  })
  it('reuses one snapshot and invalidates on configuration, data, calendar day and week changes', async () => {
    let dataRevision = 1
    let baseline = 20
    let pending = 0
    let changeWhileReadingCache = false
    const history = new Map<string,Record<string,unknown>>()
    let writes = 0
    const fetch = vi.fn(async (input: RequestInfo | URL,init?: RequestInit) => {
      const url = new URL(String(input))
      const table = url.pathname.split('/').pop()
      let data: unknown = []
      if (table === 'fitness_user_source_status') return new Response(JSON.stringify({ last_delivery_at:null,last_ingested_at:null,pending,overdue:0,quarantined:0,reconnect_required:false }),{ status:200 })
      if (table === 'fitness_user_sync_status') return new Response(JSON.stringify({ job:null,datasets:[] }),{ status:200 })
      if (init?.method === 'POST' && table === 'plan_history') {
        const row = JSON.parse(String(init.body))
        history.set(row.week_start_date,row); writes++
      } else if (table === 'fitness_data_state') data = { revision:dataRevision }
      else if (table === 'training_configs') data = { user_id:'user',goal_category:'non_race',goal_type:'maintain_fitness',goal_date:null,current_weekly_mileage:baseline,runs_per_week:4,preferred_long_run_day:'sunday',taper_weeks:3,intensity_preference:'normal',goal_time_minutes:null,custom_distance_miles:null }
      else if (table === 'user_profiles') data = { id:'user',timezone:'America/Los_Angeles',distance_unit:'mi',preferred_platform:'garmin' }
      else if (table === 'plan_history') {
        data = history.get((url.searchParams.get('week_start_date') || '').replace('eq.','')) || null
        if (changeWhileReadingCache) { dataRevision++;changeWhileReadingCache = false }
      }
      return new Response(JSON.stringify(data),{ status:200 })
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    const first = await getTrainingContext(db,'user')
    const same = await getTrainingContext(db,'user')
    expect(first.cached).toBe(false)
    expect(same.cached).toBe(true)
    expect(same.plan).toEqual(first.plan)
    expect(writes).toBe(1)
    pending = 1
    const queued = await getTrainingContext(db,'user')
    expect(queued.cached).toBe(true)
    expect(queued.dataFreshness.status).toBe('processing')
    pending = 0
    changeWhileReadingCache = true
    const changedDuringRead = await getTrainingContext(db,'user')
    expect(changedDuringRead.inputVersion).not.toBe(first.inputVersion)
    baseline = 30
    const reconfigured = await getTrainingContext(db,'user')
    expect(reconfigured.cached).toBe(false)
    expect(reconfigured.plan.week_summary.total_miles).toBeGreaterThan(first.plan.week_summary.total_miles)
    dataRevision++
    const corrected = await getTrainingContext(db,'user')
    expect(corrected.inputVersion).not.toBe(reconfigured.inputVersion)
    const tomorrow = await getTrainingContext(db,'user',{ now:new Date('2026-12-08T16:00:00Z') })
    expect(tomorrow.cached).toBe(false)
    const nextWeek = await getTrainingContext(db,'user',{ now:new Date('2026-12-14T16:00:00Z') })
    expect(nextWeek.weekStart).toBe('2026-12-14')
    expect(nextWeek.cached).toBe(false)
  })
})
