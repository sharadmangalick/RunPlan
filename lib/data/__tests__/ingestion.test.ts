import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { ingestDailyMetrics } from '../ingestion'
import { dailyDataToCandidates } from '../normalizers'

describe('daily metric corrections', () => {
  it('replaces an earlier same-provider reading while retaining fields absent from the update', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{
        id: 'day', date: '2026-12-07', resting_hr: 50, steps: 1000, total_sleep_seconds: 25200,
        sources: [{ provider: 'garmin', synced_at: '2026-12-07T08:00:00Z' }],
      }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    const db = createClient('https://example.supabase.co', 'test', { global: { fetch } })
    const metrics = dailyDataToCandidates('garmin', [], [{ date: '2026-12-07', resting_hr: 52 }], [{ date: '2026-12-07', steps: 8000 }])
    const result = await ingestDailyMetrics(db, 'user', 'garmin', metrics)
    expect(result.errors).toEqual([])
    const update = JSON.parse(fetch.mock.calls[1][1].body)
    expect(update).toMatchObject({ resting_hr: 52, steps: 8000, total_sleep_seconds: 25200 })
  })
})
