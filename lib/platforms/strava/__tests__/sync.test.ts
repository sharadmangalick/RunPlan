import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { StravaAdapter } from '../adapter'
import { getStravaSyncData } from '../sync'
import { decryptTokens, encryptTokens } from '@/lib/encryption'

vi.mock('@/lib/encryption')
const tokens = { access_token:'access',refresh_token:'refresh',expires_at:Math.floor(new Date('2026-12-08T16:00:00Z').getTime() / 1000),athlete_id:42 }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T16:00:00Z')) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('single-snapshot Strava sync', () => {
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
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('unavailable',{ status:503 })))
    await expect(new StravaAdapter().getAllData(tokens,30)).rejects.toThrow('503')
  })
  it('saves refreshed credentials before fetching and retains the athlete identity', async () => {
    vi.mocked(decryptTokens).mockReturnValue({ ...tokens,expires_at:0 })
    vi.mocked(encryptTokens).mockReturnValue({ tokens_encrypted:'rotated',iv:'iv' })
    vi.spyOn(StravaAdapter.prototype,'refreshTokens').mockResolvedValue({ success:true,tokens:{ ...tokens,athlete_id:0,access_token:'new' } })
    const fetch = vi.fn().mockResolvedValue(new Response(null,{ status:204 }))
    vi.spyOn(StravaAdapter.prototype,'getAllData').mockImplementation(async refreshed => {
      expect(fetch).toHaveBeenCalledOnce()
      expect(refreshed).toMatchObject({ access_token:'new',athlete_id:42 })
      return { activities:[],sleep:[],heartRate:[],dailySummaries:[] }
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    await getStravaSyncData(db,'user',{ id:'connection',tokens_encrypted:'old',iv:'old' })
    expect(encryptTokens).toHaveBeenCalledWith(expect.objectContaining({ access_token:'new',athlete_id:42 }))
  })
})
