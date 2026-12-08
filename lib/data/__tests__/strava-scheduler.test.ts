import { afterEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { syncReportingStravaConnections } from '../sync-strava'
import { syncStravaConnection } from '@/lib/platforms/strava/sync'

vi.mock('@/lib/platforms/strava/sync',async importOriginal => ({ ...await importOriginal<typeof import('@/lib/platforms/strava/sync')>(),syncStravaConnection:vi.fn() }))
afterEach(() => { vi.restoreAllMocks();vi.clearAllMocks();vi.useRealTimers() })

function client() {
  return createClient('https://example.supabase.co','test',{ global:{ fetch:async input => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/training_configs')) {
      expect(url.searchParams.get('email_enabled')).toBe('eq.true')
      return new Response(JSON.stringify([{ user_id:'one' },{ user_id:'two' }]))
    }
    if (url.pathname.endsWith('/platform_connections')) {
      expect(url.searchParams.get('platform')).toBe('eq.strava')
      expect(url.searchParams.get('status')).toBe('eq.active')
      return new Response(JSON.stringify([{ id:'first',user_id:'one',tokens_encrypted:'encrypted',iv:'iv' },{ id:'second',user_id:'two',tokens_encrypted:'encrypted',iv:'iv' }]))
    }
    return new Response(JSON.stringify([{ id:'one',timezone:'America/Los_Angeles' },{ id:'two',timezone:'Europe/Paris' }]))
  } } })
}

describe('scheduled Strava isolation',() => {
  it('continues syncing other accounts when one provider connection fails',async () => {
    vi.spyOn(console,'error').mockImplementation(() => {})
    vi.mocked(syncStravaConnection).mockRejectedValueOnce(new Error('revoked')).mockResolvedValueOnce('synced')
    expect(await syncReportingStravaConnections(client())).toEqual({ synced:1,failed:1,skipped:0,deferred:0,failure_reasons:{ sync_failed:1 } })
    expect(syncStravaConnection).toHaveBeenLastCalledWith(expect.anything(),'two',expect.objectContaining({ id:'second' }),'Europe/Paris',false)
  })
  it('explicitly defers remaining work rather than overrunning the serverless deadline',async () => {
    vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-08T02:00:00Z'))
    vi.mocked(syncStravaConnection).mockImplementationOnce(async () => { vi.setSystemTime(Date.now() + 46000);return 'synced' })
    expect(await syncReportingStravaConnections(client())).toEqual({ synced:1,failed:0,skipped:0,deferred:1,failure_reasons:{} })
    expect(syncStravaConnection).toHaveBeenCalledOnce()
  })
})
