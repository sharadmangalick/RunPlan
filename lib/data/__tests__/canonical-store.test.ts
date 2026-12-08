import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { getUnifiedPlatformData } from '../fetch'

describe('health-only canonical reads', () => {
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
