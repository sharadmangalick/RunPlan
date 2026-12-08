import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { getGarminDataset,GARMIN_DATASETS,verifyGarminSyncIdentity } from '@/lib/platforms/garmin/sync'
import { getWebhookHealthData } from '@/lib/platforms/garmin/webhook-data'
import { freshGarminTokens } from '@/lib/platforms/garmin/tokens'
import { ProviderHttpError } from '@/lib/platforms/http'
import { syncUserFitnessData } from '../sync'

vi.mock('@/lib/platforms/garmin/sync',() => ({ GARMIN_DATASETS:['activities','sleep','daily'],getGarminDataset:vi.fn(),verifyGarminSyncIdentity:vi.fn() }))
vi.mock('@/lib/platforms/garmin/tokens',() => ({ freshGarminTokens:vi.fn() }))
vi.mock('@/lib/platforms/garmin/webhook-data',() => ({ getWebhookHealthData:vi.fn() }))
const empty = { activities:[],sleep:[],heartRate:[],dailySummaries:[],vo2max:[] }
const tokens = { access_token:'persisted-access',refresh_token:'persisted-refresh',expires_at:2208988800,user_id:'verified-id',token_type:'Bearer' }
function harness(mode = 'foreground',writeFailure = false,existing = false) {
  const calls:Array<{ name:string;body:Record<string,unknown> }> = []
  let job = { id:'job',owner:existing ? 'another-owner' : '',user_id:'user',connection_id:'connection',connection_generation:'generation',garmin_user_id:'verified-id',mode,
    status:'running',usable:false,started_at:new Date().toISOString(),expires_at:new Date(Date.now()+240000).toISOString(),completed_at:null as string | null }
  const fetch = vi.fn(async (input:RequestInfo | URL,init?:RequestInit) => {
    const url = new URL(String(input)),name = url.pathname.split('/').pop()!,body = JSON.parse(String(init?.body || '{}'))
    let response:unknown
    if (name === 'claim_fitness_sync') { if (!job.owner) job = { ...job,owner:body.p_owner,mode:body.p_mode };response = job }
    else if (name === 'fitness_sync_jobs') response = { ...job,status:'complete',usable:true }
    else if (name === 'finish_fitness_sync') {
      job = { ...job,status:body.p_fatal || !body.p_usable ? 'failed' : body.p_had_errors ? 'partial' : 'complete',usable:body.p_usable && !body.p_fatal,completed_at:new Date().toISOString() };response = job
    } else if (name === 'commit_fitness_sync_window' && writeFailure && body.p_dataset === 'sleep')
      return new Response(JSON.stringify({ message:'canonical write failed' }),{ status:500 })
    else if (name === 'platform_connections') response = [{ id:'connection' }]
    else if (name === 'user_profiles') response = { timezone:'UTC' }
    else if (name === 'fitness_dataset_sync') response = GARMIN_DATASETS.map(dataset => ({ dataset,pull_status:'unknown',pull_failures:0,live_cursor:null,last_success_at:null,next_pull_at:'2000-01-01T00:00:00Z',reconcile_failures:0,reconcile_cursor:null,next_reconcile_at:'2000-01-01T00:00:00Z' }))
    else if (name.startsWith('apple_health_')) return new Response(null,{ status:200,headers:{ 'content-range':'*/0' } })
    else if (!['commit_fitness_sync_window','fail_fitness_sync_window','note_fitness_sync_error'].includes(name)) throw new Error(`Unexpected sync request: ${name}`)
    calls.push({ name,body })
    return new Response(response === undefined ? null : JSON.stringify(response),{ status:response === undefined ? 204 : 200 })
  })
  return { db:createClient<Database>('https://example.supabase.co','test',{ global:{ fetch } }),calls,get job() { return job } }
}
beforeEach(() => {
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-07T16:00:00Z'));vi.clearAllMocks()
  vi.mocked(freshGarminTokens).mockResolvedValue(tokens)
  vi.mocked(getWebhookHealthData).mockResolvedValue(empty)
  vi.mocked(getGarminDataset).mockResolvedValue(empty)
  vi.mocked(verifyGarminSyncIdentity).mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())
describe('durable per-user fitness sync',() => {
  it('fetches with persisted credentials once and commits each type/window independently without inferred calendar coverage',async () => {
    const { db,calls } = harness()
    await syncUserFitnessData(db,'user')
    expect(freshGarminTokens).toHaveBeenCalledExactlyOnceWith(db,'user','connection')
    expect(calls.filter(call => call.name === 'commit_fitness_sync_window')).toHaveLength(21)
    expect(calls.some(call => call.name === 'fitness_sync_coverage')).toBe(false)
    expect(getGarminDataset).toHaveBeenCalledWith(tokens,'activities',expect.any(Object),expect.any(AbortSignal))
  })
  it('keeps successful sleep and daily pulls when workouts fail, with truthful per-type push evidence and backoff',async () => {
    vi.mocked(getWebhookHealthData).mockResolvedValue({ ...empty,dailySummaries:[{ date:'2026-12-07',steps:8000 }] })
    vi.mocked(getGarminDataset).mockImplementation(async (_tokens,dataset) => { if (dataset === 'activities') throw new ProviderHttpError('Garmin',429,3600000);return empty })
    const { db,calls } = harness();await syncUserFitnessData(db,'user')
    const failures = calls.filter(call => call.name === 'fail_fitness_sync_window')
    expect(failures.map(call => call.body)).toEqual([expect.objectContaining({ p_dataset:'activities',p_error:'rate_limited',p_recent_push:false,p_retry_seconds:3600 })])
    expect(calls.filter(call => call.name === 'commit_fitness_sync_window')).toHaveLength(14)
    expect(calls.find(call => call.name === 'finish_fitness_sync')?.body).toMatchObject({ p_had_errors:true,p_usable:true,p_fatal:false })
  })
  it('uses recent pushed measurements without reingesting/stamping them now when pull authorization fails',async () => {
    vi.mocked(freshGarminTokens).mockRejectedValue(new Error('OAuth unavailable'))
    vi.mocked(getWebhookHealthData).mockResolvedValue({ ...empty,dailySummaries:[{ date:'2026-12-07',steps:8000 }] })
    const { db,calls } = harness();await syncUserFitnessData(db,'user')
    expect(getGarminDataset).not.toHaveBeenCalled()
    expect(calls.filter(call => call.name === 'commit_fitness_sync_window')).toHaveLength(0)
    expect(calls.filter(call => call.name === 'fail_fitness_sync_window').map(call => [call.body.p_dataset,call.body.p_recent_push])).toEqual([['activities',false],['sleep',false],['daily',true]])
  })
  it('persists only classified HTTP status and reason for provider read failures',async () => {
    vi.mocked(getGarminDataset).mockRejectedValue(new ProviderHttpError('Garmin',400,null,'invalid_pull_token'))
    const { db,calls } = harness()
    await expect(syncUserFitnessData(db,'user')).rejects.toThrow('could not verify current data')
    expect(calls.filter(call => call.name === 'note_fitness_sync_error').map(call => call.body.p_code)).toEqual(Array(3).fill('provider_http_400_invalid_pull_token'))
  })
  it('does not use stale push data or unpersisted rotated credentials',async () => {
    vi.mocked(freshGarminTokens).mockRejectedValue(new Error('Failed to persist refreshed credentials'))
    vi.mocked(getWebhookHealthData).mockResolvedValue({ ...empty,dailySummaries:[{ date:'2026-11-30',steps:8000 }] })
    await expect(syncUserFitnessData(harness().db,'user')).rejects.toThrow('could not verify current data')
    expect(getGarminDataset).not.toHaveBeenCalled()
  })
  it('refuses credentials for a different Garmin identity before reading any provider dataset',async () => {
    vi.mocked(freshGarminTokens).mockResolvedValue({ ...tokens,user_id:'different-garmin-user' })
    vi.mocked(verifyGarminSyncIdentity).mockRejectedValue(new Error('Garmin credentials do not match verified sync routing'))
    await expect(syncUserFitnessData(harness().db,'user')).rejects.toThrow('could not verify current data')
    expect(getGarminDataset).not.toHaveBeenCalled()
  })
  it('verifies stale OAuth identity metadata against Garmin Wellness instead of guessing or rewriting routing',async () => {
    vi.mocked(freshGarminTokens).mockResolvedValue({ ...tokens,user_id:'oauth-subject' })
    await syncUserFitnessData(harness().db,'user')
    expect(verifyGarminSyncIdentity).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ user_id:'oauth-subject' }),'verified-id',expect.any(AbortSignal))
    expect(getGarminDataset).toHaveBeenCalledTimes(21)
  })
  it('propagates canonical write failure even when push fallback is fresh, after sibling commits finish',async () => {
    vi.mocked(getWebhookHealthData).mockResolvedValue({ ...empty,dailySummaries:[{ date:'2026-12-07',steps:8000 }] })
    const { db,calls } = harness('foreground',true)
    await expect(syncUserFitnessData(db,'user')).rejects.toThrow('could not verify current data')
    expect(calls.at(-1)?.name).toBe('finish_fitness_sync')
    expect(calls.at(-1)?.body.p_fatal).toBe(true)
    expect(calls.filter(call => call.name === 'commit_fitness_sync_window')).toHaveLength(14)
  })
  it('joins an existing durable job instead of issuing duplicate provider requests',async () => {
    const { db } = harness('foreground',false,true),work = syncUserFitnessData(db,'user')
    await vi.advanceTimersByTimeAsync(1000);await work
    expect(getGarminDataset).not.toHaveBeenCalled()
    expect(freshGarminTokens).not.toHaveBeenCalled()
  })
  it('bounds each reconciliation to one recent and one historical 24h window per dataset',async () => {
    const { db,calls } = harness('reconcile');await syncUserFitnessData(db,'user','reconcile')
    const windows = calls.filter(call => call.name === 'commit_fitness_sync_window')
    expect(windows).toHaveLength(6)
    expect(windows.filter(call => call.body.p_phase === 'history')).toHaveLength(3)
    expect(windows.filter(call => call.body.p_phase === 'live').every(call => call.body.p_start === '2026-12-06T16:00:00.000Z')).toBe(true)
    expect(windows.every(call => Date.parse(String(call.body.p_end))-Date.parse(String(call.body.p_start)) <= 86400000)).toBe(true)
  })
})
