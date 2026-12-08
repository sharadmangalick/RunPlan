import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { syncStravaConnection } from '../sync'
import { StravaAdapter } from '../adapter'
import { freshConnectionTokens } from '@/lib/platforms/refresh'
import { ProviderHttpError } from '../../http'

vi.mock('@/lib/platforms/refresh')
const connection = { id:'connection',tokens_encrypted:'encrypted',iv:'iv' }
const empty = { activities:[],sleep:[],heartRate:[],dailySummaries:[] }
beforeEach(() => {
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-08T02:00:00Z'))
  vi.mocked(freshConnectionTokens).mockResolvedValue({ access_token:'access',refresh_token:'refresh',expires_at:1800000000,athlete_id:42 })
})
afterEach(() => { vi.restoreAllMocks();vi.clearAllMocks();vi.useRealTimers() })

function client(claim:string | null = 'attempt',failCommit = false) {
  const calls:Array<{ name:string; body:Record<string,unknown> }> = []
  const db = createClient('https://example.supabase.co','test',{ global:{ fetch:async (url,options) => {
    const name = new URL(String(url)).pathname.split('/').at(-1)!
    calls.push({ name,body:JSON.parse(String(options?.body)) })
    if (name === 'begin_strava_sync') return new Response(JSON.stringify(claim),{ headers:{ 'Content-Type':'application/json' } })
    if (name === 'complete_strava_sync' && failCommit) return new Response(JSON.stringify({ message:'write failed' }),{ status:400 })
    return new Response(null,{ status:204 })
  } } })
  return { db,calls }
}

describe('persisted Strava snapshot orchestration',() => {
  it('commits verified empty coverage, not an invented workout or health measurement',async () => {
    vi.spyOn(StravaAdapter.prototype,'getAllData').mockResolvedValue(empty)
    const { db,calls } = client()
    expect(await syncStravaConnection(db,'user',connection,'America/Los_Angeles')).toBe('synced')
    expect(calls.map(call => call.name)).toEqual(['begin_strava_sync','complete_strava_sync'])
    expect(calls[1].body).toMatchObject({ p_attempt_id:'attempt',p_records:[] })
    expect(calls[1].body.p_complete_dates).toContain('2026-12-06')
    expect(calls[1].body.p_complete_dates).not.toContain('2026-12-07')
  })
  it('does not replace a previously complete daily aggregate with the partial first fetched day',async () => {
    vi.spyOn(StravaAdapter.prototype,'getAllData').mockResolvedValue({ ...empty,dailySummaries:[{ date:'2026-10-25',active_minutes:10 },{ date:'2026-12-07',active_minutes:30 }] })
    const { db,calls } = client()
    await syncStravaConnection(db,'user',connection,'America/Los_Angeles')
    expect(calls[1].body.p_records).toHaveLength(1)
    expect(calls[1].body.p_records).toEqual([expect.objectContaining({ source_id:'2026-12-07' })])
  })
  it('records an authorization failure without ever claiming coverage or successful ingestion',async () => {
    vi.spyOn(StravaAdapter.prototype,'getAllData').mockRejectedValue(new ProviderHttpError('Strava',403,null))
    const { db,calls } = client()
    await expect(syncStravaConnection(db,'user',connection)).rejects.toThrow('403')
    expect(calls.map(call => call.name)).toEqual(['begin_strava_sync','fail_strava_sync'])
    expect(calls[1].body).toMatchObject({ p_error_code:'authorization' })
  })
  it('does not report success if the atomic snapshot transaction fails',async () => {
    vi.spyOn(StravaAdapter.prototype,'getAllData').mockResolvedValue(empty)
    const { db,calls } = client('attempt',true)
    await expect(syncStravaConnection(db,'user',connection)).rejects.toThrow('write failed')
    expect(calls.at(-1)?.name).toBe('fail_strava_sync')
  })
  it('does not fetch an overlapping or not-yet-due scheduled connection',async () => {
    const fetch = vi.spyOn(StravaAdapter.prototype,'getAllData')
    const { db,calls } = client(null)
    expect(await syncStravaConnection(db,'user',connection,undefined,false)).toBe('skipped')
    expect(fetch).not.toHaveBeenCalled()
    expect(calls).toHaveLength(1)
  })
})
