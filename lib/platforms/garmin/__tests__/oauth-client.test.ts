import { afterEach, describe, expect, it, vi } from 'vitest'
import { GarminOAuthClient, refreshAccessToken,exchangeCodeForTokens } from '../oauth-client'
import { GarminAdapter } from '../adapter'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('Garmin pull response handling', () => {
  it('adds the server-only partner pull token to data reads, not identity reads or logs',async () => {
    vi.stubEnv('GARMIN_PULL_TOKEN','private+pull/token&value')
    const info = vi.spyOn(console,'info').mockImplementation(() => {})
    const fetch = vi.fn(async (input:RequestInfo | URL) => new Response(JSON.stringify(String(input).includes('/user/id') ? { userId:'wellness-id' } : [])))
    vi.stubGlobal('fetch',fetch)
    try {
      const client = new GarminOAuthClient('access')
      await client.getActivities(1);await client.getSleepData(1);await client.getDailySummaries(1)
      await client.getUserId(AbortSignal.timeout(1000))
      const urls = fetch.mock.calls.map(([url]) => new URL(String(url)))
      expect(urls.slice(0,3).every(url => url.searchParams.get('token') === 'private+pull/token&value')).toBe(true)
      expect(urls[3].searchParams.has('token')).toBe(false)
      expect(JSON.stringify(info.mock.calls)).not.toContain('private+pull')
    } finally { info.mockRestore() }
  })
  it('resolves the Wellness identity even when token exchange returns a different OAuth subject',async () => {
    vi.stubEnv('GARMIN_CLIENT_ID','client');vi.stubEnv('GARMIN_CLIENT_SECRET','secret');vi.stubEnv('NEXT_PUBLIC_GARMIN_REDIRECT_URI','https://example.test/callback')
    const fetch = vi.fn(async (_url:RequestInfo | URL,options?:RequestInit) => new Response(JSON.stringify(options?.method === 'POST'
      ? { access_token:'access',refresh_token:'refresh',expires_in:3600,user_id:'oauth-subject' } : { userId:'wellness-routing-id' })))
    vi.stubGlobal('fetch',fetch)
    expect((await exchangeCodeForTokens('authorization-code','verifier')).user_id).toBe('wellness-routing-id')
    expect(String(fetch.mock.calls[1][0])).toContain('/user/id')
  })
  it.each([true, false])('accepts array or wrapped responses (bare array: %s)', async bare => {
    const activity = { activityId: 123, startTimeInSeconds: 1796483966, durationInSeconds: 4290 }
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(bare ? [activity] : { activities: [activity] })))
    vi.stubGlobal('fetch', fetch)
    expect(await new GarminOAuthClient('test').getActivities(1)).toEqual([activity])
    expect(fetch.mock.calls[0][1].cache).toBe('no-store')
  })

  it('surfaces authorization failures rather than returning an empty activity list', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('expired', { status: 401 })))
    await expect(new GarminOAuthClient('test').getActivities(7)).rejects.toThrow('401')
  })

  it('preserves the refresh token when Garmin does not rotate it', async () => {
    vi.stubEnv('GARMIN_CLIENT_ID', 'test-client')
    vi.stubEnv('GARMIN_CLIENT_SECRET', 'test-secret')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600,user_id:'oauth-subject-not-wellness-identity' }))))
    const tokens = await refreshAccessToken('original-refresh')
    expect(tokens.refresh_token).toBe('original-refresh')
    expect(tokens.user_id).toBe('')
    expect(new GarminAdapter().isTokenValid(tokens)).toBe(true)
    expect(new GarminAdapter().isTokenValid({ ...tokens, expires_at: Math.floor(Date.now() / 1000) + 60 })).toBe(false)
  })
})
