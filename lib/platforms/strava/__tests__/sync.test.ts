import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { StravaAdapter } from '../adapter'
import { getStravaSyncData } from '../sync'
import { freshConnectionTokens } from '@/lib/platforms/refresh'
import { activityToCandidate, dailyDataToCandidates } from '@/lib/data/normalizers'
import { StravaClient } from '../client'

vi.mock('@/lib/platforms/refresh')
const tokens = { access_token:'access',refresh_token:'refresh',expires_at:Math.floor(new Date('2026-12-08T16:00:00Z').getTime() / 1000),athlete_id:42 }
const rawActivity = { id:1,name:'Evening run',type:'Run',sport_type:'Run',start_date:'2026-12-07T00:30:00Z',start_date_local:'2026-12-06T16:30:00Z',distance:5031.24,moving_time:1735,elapsed_time:1800,total_elevation_gain:0,average_speed:3,max_speed:4,has_heartrate:true,average_heartrate:140,average_cadence:80 }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T16:00:00Z')) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('single-snapshot Strava sync', () => {
  it('preserves provider precision and buckets activity summaries and HR in the user time zone',async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify([rawActivity]))))
    const data = await new StravaAdapter('America/Los_Angeles').getAllData(tokens,43)
    const candidate = activityToCandidate(data.activities[0],'strava')
    expect(candidate).toMatchObject({ duration_seconds:1735,elevation_gain_meters:0,avg_cadence:160 })
    expect(candidate.distance_meters).toBeCloseTo(5031.24,8)
    expect(data.dailySummaries[0].date).toBe('2026-12-06')
    expect(data.heartRate[0]).toMatchObject({ date:'2026-12-06',avg_hr:140 })
    expect(data.heartRate[0].resting_hr).toBeUndefined()
    expect(dailyDataToCandidates('strava',[],data.heartRate,data.dailySummaries)[0]).toMatchObject({ resting_hr:null,active_calories:null })
  })
  it('does not double cycling cadence or mistake cycling work for metabolic calories',async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify([{ ...rawActivity,type:'Ride',sport_type:'Ride',kilojoules:800,average_cadence:80 }]))))
    const data = await new StravaAdapter().getAllData(tokens,43)
    expect(data.activities[0]).toMatchObject({ type:'bike',avg_cadence:80,elevation_gain_ft:0 })
    expect(data.activities[0].calories).toBeUndefined()
    expect(data.dailySummaries[0].active_calories).toBeUndefined()
  })
  it('retains explicit calorie and cadence zeros without claiming partial daily calories are complete',async () => {
    const known = { ...rawActivity,calories:0,average_cadence:0 }
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response(JSON.stringify([known])))
      .mockResolvedValueOnce(new Response(JSON.stringify([known,{ ...rawActivity,id:2 }]))))
    const adapter = new StravaAdapter()
    const first = await adapter.getAllData(tokens,43)
    expect(first.activities[0]).toMatchObject({ calories:0,avg_cadence:0 })
    expect(first.dailySummaries[0].active_calories).toBe(0)
    expect((await adapter.getAllData(tokens,43)).dailySummaries[0].active_calories).toBeUndefined()
  })
  it('refuses malformed required activity measurements instead of fabricating zeros',async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify([{ ...rawActivity,distance:null }]))))
    await expect(new StravaAdapter().getAllData(tokens,43)).rejects.toThrow('Invalid Strava activity')
  })
  it('fetches all pages with the same snapshot cutoff',async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(Array.from({ length:100 },(_,id) => ({ ...rawActivity,id:id + 1 })))))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ ...rawActivity,id:101 }])))
    vi.stubGlobal('fetch',fetch)
    expect(await new StravaClient('access').fetchActivitiesForDays(43)).toHaveLength(101)
    const urls = fetch.mock.calls.map(([url]) => new URL(url))
    expect(urls.map(url => url.searchParams.get('page'))).toEqual(['1','2'])
    expect(urls[0].searchParams.get('before')).toBe(urls[1].searchParams.get('before'))
    expect(urls[0].searchParams.get('after')).toBe(urls[1].searchParams.get('after'))
  })
  it('fetches once and preserves the actual UTC instant rather than the local label', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ id:1,name:'Run',type:'Run',sport_type:'Run',start_date:'2026-12-01T16:00:00Z',start_date_local:'2026-12-01T08:00:00Z',distance:5000,moving_time:1800,elapsed_time:1800,total_elevation_gain:20,average_speed:3,max_speed:4,has_heartrate:true,average_heartrate:140 }]),{ status:200 }))
    vi.stubGlobal('fetch',fetch)
    const data = await new StravaAdapter().getAllData(tokens,30)
    expect(fetch).toHaveBeenCalledOnce()
    expect(data.activities[0].date.toISOString()).toBe('2026-12-01T16:00:00.000Z')
    expect(data.dailySummaries).toHaveLength(1)
    expect(data.dailySummaries[0].steps).toBeUndefined()
  })
  it('surfaces provider failures instead of returning an empty history', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('forbidden',{ status:403 })))
    await expect(new StravaAdapter().getAllData(tokens,30)).rejects.toThrow('403')
  })
  it('fetches only with credentials from the distributed refresh service', async () => {
    vi.mocked(freshConnectionTokens).mockResolvedValue({ ...tokens,access_token:'new' })
    vi.spyOn(StravaAdapter.prototype,'getAllData').mockImplementation(async refreshed => {
      expect(refreshed).toMatchObject({ access_token:'new',athlete_id:42 })
      return { activities:[],sleep:[],heartRate:[],dailySummaries:[] }
    })
    const db = createClient('https://example.supabase.co','test')
    await getStravaSyncData(db,'user',{ id:'connection',tokens_encrypted:'old',iv:'old' })
    expect(freshConnectionTokens).toHaveBeenCalledWith(db,'user','connection','strava',expect.any(Function),expect.any(Function))
  })
})
