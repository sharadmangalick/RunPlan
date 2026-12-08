import { afterEach, describe, expect, it, vi } from 'vitest'
import { providerFetch, ProviderHttpError } from '../http'
afterEach(() => { vi.unstubAllGlobals();vi.useRealTimers() })
describe('bounded provider retries', () => {
  it('classifies known Garmin failures without retaining private response details',async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('InvalidPullTokenException: private-provider-detail',{ status:400 })))
    const error = await providerFetch('Garmin','https://example.com').catch(error => error)
    expect(error).toMatchObject({ status:400,code:'invalid_pull_token' })
    expect(JSON.stringify(error)).not.toContain('private-provider-detail')
  })
  it('bounds inspected error bytes and cancels the remaining response stream',async () => {
    const cancel = vi.fn()
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(8192)+'InvalidPullTokenException')) },cancel })
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{ status:400 })))
    await expect(providerFetch('Garmin','https://example.com')).rejects.toMatchObject({ status:400,code:null })
    expect(cancel).toHaveBeenCalledOnce()
  })
  it('does not expose tokens or provider payloads in authorization errors',async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token:'private-token',errors:[{ resource:'AccessToken',field:'activity:read_permission',code:'missing' }] }),{ status:401 })))
    await expect(providerFetch('Garmin','https://example.com')).rejects.toMatchObject({ status:401,message:'Garmin API request failed (401)' })
  })
  it('retries throttled reads only after Retry-After, then returns the successful response', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn().mockResolvedValueOnce(new Response('throttled',{ status:429,headers:{ 'retry-after':'2' } })).mockResolvedValue(new Response('[]'))
    vi.stubGlobal('fetch',fetch)
    const pending = providerFetch('Garmin','https://example.com/data')
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetch).toHaveBeenCalledOnce()
    await vi.runAllTimersAsync()
    expect((await pending).status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('defers long server backoff and exposes structured status instead of retrying early', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('throttled',{ status:429,headers:{ 'retry-after':'60' } }))
    vi.stubGlobal('fetch',fetch)
    await expect(providerFetch('Strava','https://example.com')).rejects.toMatchObject({ status:429,retryAfterMilliseconds:60000 })
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('does not replay OAuth-style POST requests or permanent client errors', async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response('unavailable',{ status:503 }))
    vi.stubGlobal('fetch',fetch)
    await expect(providerFetch('Garmin','https://example.com',{ method:'POST' })).rejects.toBeInstanceOf(ProviderHttpError)
    expect(fetch).toHaveBeenCalledOnce()
    fetch.mockResolvedValue(new Response('forbidden',{ status:403 }))
    await expect(providerFetch('Garmin','https://example.com')).rejects.toMatchObject({ status:403 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('bounds retries for transient server errors', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn().mockImplementation(async () => new Response('unavailable',{ status:503 }))
    vi.stubGlobal('fetch',fetch)
    const pending = expect(providerFetch('Strava','https://example.com')).rejects.toMatchObject({ status:503 })
    await vi.runAllTimersAsync()
    await pending
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
