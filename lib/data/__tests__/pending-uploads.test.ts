import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { processPendingFitnessUploads } from '../process-pending'
import { parseAppleUpload, processStoredAppleRow } from '@/lib/platforms/apple-health/ingestion'

describe('durable processing outcomes', () => {
  it('excludes unused/orphan events from the measurement queue and preserves per-delivery transactional outcomes', async () => {
    let items:Array<{ id:string; records?:unknown[]; error?:string }> = []
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('classify_garmin_backlog')) return new Response(JSON.stringify({ ignored:1000,quarantined:2 }))
      if (url.includes('ingest_garmin_batch')) {
        items = JSON.parse(String(init?.body)).p_items
        return new Response(JSON.stringify({ processed:0,ignored:0,failed:1,quarantined:1 }))
      }
      if (url.includes('get_pending_garmin_batch')) {
        expect(JSON.parse(String(init?.body))).toEqual({ p_limit:100 })
        return new Response(JSON.stringify([
        { id:'one',user_id:'user',garmin_user_id:'garmin-user',webhook_type:'activity',attempts:0,created_at:'2026-01-02T10:00:00Z',payload:{ activityId:1,startTimeInSeconds:1767261600,durationInSeconds:600,distanceInMeters:1000,activityType:'RUNNING' } },
        { id:'two',user_id:'user',garmin_user_id:'garmin-user',webhook_type:'sleep',attempts:0,created_at:'2026-01-02T10:00:00Z',payload:{} },
      ]),{ status:200 }) }
      return new Response('[]',{ status:200 })
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
    expect(await processPendingFitnessUploads(db)).toEqual({ processed:0,ignored:1000,failed:1,quarantined:3 })
    expect(items).toHaveLength(2)
    expect(items[0].records).toHaveLength(1)
    expect(items[1].error).toContain('No valid supported measurements')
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
