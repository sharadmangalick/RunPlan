import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { ingestDailyMetrics, assertIngestionSucceeded } from '../ingestion'
import { dailyDataToCandidates } from '../normalizers'

describe('transactional ingestion boundary', () => {
  it('submits source corrections to the atomic transaction rather than skipping existing identities', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ action:'merged' }),{ status:200 }))
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    const metrics = dailyDataToCandidates('garmin',[],[{ date:'2026-12-07',resting_hr:52 }],[{ date:'2026-12-07',steps:8000,stress_level:0 }])
    const result = await ingestDailyMetrics(db,'user','garmin',metrics)
    expect(result).toMatchObject({ merged:1,errors:[] })
    expect(fetch).toHaveBeenCalledOnce()
    expect(String(fetch.mock.calls[0][0])).toContain('/rpc/upsert_fitness_source')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ p_user_id:'user',p_provider:'garmin',p_kind:'daily',p_source_id:'2026-12-07',p_data:{ resting_hr:52,steps:8000,stress_level:0 } })
  })
  it('surfaces transaction failures to upload callers', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message:'write failed' }),{ status:400 }))
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    const result = await ingestDailyMetrics(db,'user','garmin',dailyDataToCandidates('garmin',[],[],[{ date:'2026-12-07',steps:0 }]))
    expect(result.errors[0]).toContain('write failed')
    expect(() => assertIngestionSucceeded(result)).toThrow('write failed')
  })
})
