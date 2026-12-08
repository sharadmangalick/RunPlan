import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { getUnifiedPlatformData } from '../fetch'

describe('health-only canonical reads', () => {
  it('excludes Garmin coverage inferred from upload windows without dropping actual measurements',async () => {
    const fetch = vi.fn(async (input:RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('fitness_sync_coverage')) expect(url.searchParams.get('provider')).toBe('neq.garmin')
      return new Response('[]')
    })
    await getUnifiedPlatformData(createClient('https://example.supabase.co','test',{ global:{ fetch } }),'user',30)
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('keeps activity heart rate without inventing a resting heart rate',async () => {
    const fetch = vi.fn(async (input:RequestInfo | URL) => new Response(JSON.stringify(String(input).includes('canonical_daily_metrics')
      ? [{ date:'2026-12-06',resting_hr:null,avg_hr:140,max_hr:165 }] : [])))
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    expect((await getUnifiedPlatformData(db,'user',30)).heartRate[0]).toMatchObject({ avg_hr:140,max_hr:165,resting_hr:undefined })
  })
  it('reads past the first page with stable activity ordering and surfaces later-page failures', async () => {
    const rows = Array.from({ length:501 },(_,index) => ({ id:String(index),start_time:'2026-12-01T10:00:00Z',activity_type:'walk',duration_seconds:60,distance_meters:100 }))
    let fail = false
    const fetch = vi.fn(async (input:RequestInfo | URL) => {
      const url = new URL(String(input))
      if (!url.pathname.includes('canonical_activities')) return new Response('[]')
      expect(url.searchParams.get('order')).toBe('start_time.desc,id.desc')
      const offset = Number(url.searchParams.get('offset'))
      if (fail && offset) return new Response(JSON.stringify({ message:'page unavailable' }),{ status:400 })
      return new Response(JSON.stringify(rows.slice(offset,offset + 500)))
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    expect((await getUnifiedPlatformData(db,'user',30)).activities).toHaveLength(501)
    fail = true
    await expect(getUnifiedPlatformData(db,'user',30)).rejects.toThrow('page unavailable')
  })
  it('returns sleep, HR, body battery and measured zeros without requiring activities', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(String(input).includes('canonical_daily_metrics') ? [{
      date:'2026-12-06',total_sleep_seconds:25200,resting_hr:50,body_battery_high:0,stress_level:0,steps:null,active_calories:0,
    }] : []),{ status:200 }))
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    const data = await getUnifiedPlatformData(db,'user',30)
    expect(data.activities).toEqual([])
    expect(data.sleep[0].total_sleep_hours).toBe(7)
    expect(data.heartRate[0].resting_hr).toBe(50)
    expect(data.dailySummaries[0]).toMatchObject({ body_battery_high:0,stress_level:0,active_calories:0 })
    expect(data.dailySummaries[0].steps).toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
