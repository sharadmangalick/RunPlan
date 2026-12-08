import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { processPendingFitnessUploads } from '../process-pending'
import { parseAppleUpload, processStoredAppleRow } from '@/lib/platforms/apple-health/ingestion'

describe('durable processing outcomes', () => {
  it('does not mark failed or unknown Garmin deliveries processed', async () => {
    const updates: Array<Record<string,unknown>> = []
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === 'PATCH') { updates.push(JSON.parse(String(init.body))); return new Response(null,{ status:204 }) }
      if (url.includes('/rpc/')) return new Response(JSON.stringify({ message:'canonical write failed' }),{ status:400 })
      if (url.includes('platform_connections')) return new Response(JSON.stringify({ id:'conn',user_id:'user' }),{ status:200 })
      if (url.includes('garmin_webhook_deliveries')) return new Response(JSON.stringify([
        { id:'one',user_id:'user',garmin_user_id:'garmin-user',webhook_type:'activity',attempts:0,created_at:'2026-01-02T10:00:00Z',payload:{ activityId:1,startTimeInSeconds:1767261600,durationInSeconds:600,distanceInMeters:1000,activityType:'RUNNING' } },
        { id:'two',user_id:'user',garmin_user_id:'garmin-user',webhook_type:'unknown_type',attempts:0,created_at:'2026-01-02T10:00:00Z',payload:{} },
      ]),{ status:200 })
      return new Response('[]',{ status:200 })
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    expect(await processPendingFitnessUploads(db)).toEqual({ processed:0,ignored:0,failed:2 })
    expect(updates).toHaveLength(2)
    expect(updates.every(update => update.processed === false && update.processing_status === 'failed' && update.next_attempt_at)).toBe(true)
  })
  it('retains failed Apple uploads as pending with a visible error', async () => {
    let update: Record<string,unknown> = {}
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/rpc/')) return new Response(JSON.stringify({ message:'write failed' }),{ status:400 })
      update = JSON.parse(String(init?.body))
      return new Response(null,{ status:204 })
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    await expect(processStoredAppleRow(db,'daily',{ user_id:'user',date:'2026-01-01',steps:0,synced_at:'2026-01-02T00:00:00Z' })).rejects.toThrow('write failed')
    expect(update).toMatchObject({ canonical_processed:false,canonical_attempts:1 })
    expect(update.canonical_error).toContain('write failed')
  })
  it('validates offset instants, removes batch duplicates, and preserves zeros', () => {
    const workout = { source_activity_id:'one',start_time:'2026-01-01T08:00:00-08:00',duration_seconds:600,distance_meters:0 }
    expect(parseAppleUpload([workout,{ ...workout,duration_seconds:900 }],'workout')).toMatchObject([{ start_time:'2026-01-01T16:00:00.000Z',duration_seconds:900,distance_meters:0 }])
    expect(() => parseAppleUpload([{ ...workout,start_time:'2026-01-01T08:00:00' }],'workout')).toThrow('UTC/offset instant')
    expect(() => parseAppleUpload([{ date:'2026-02-31',steps:0 }],'daily')).toThrow('calendar date')
    expect(() => parseAppleUpload([{ date:'2026-01-01',steps:-1 }],'daily')).toThrow('steps')
  })
})
