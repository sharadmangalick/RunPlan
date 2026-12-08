import { describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { assertCurrentFitnessSource,MissingFitnessSourceError } from '../source-access'

function harness(garmin:number,apple:number,fail = false) {
  const fetch = vi.fn(async (input:RequestInfo | URL) => {
    const url = new URL(String(input))
    if (fail) return new Response(JSON.stringify({ message:'source lookup failed' }),{ status:500 })
    const count = url.pathname.includes('platform_connections') ? garmin : apple
    return new Response(null,{ status:200,headers:{ 'content-range':`*/${count}` } })
  })
  return { db:createClient('https://example.supabase.co','test',{ global:{ fetch } }),fetch }
}
const retired = { strava_retired_at:'2026-12-08T00:00:00Z' }
describe('retired provider source eligibility',() => {
  it('blocks retired-only users rather than generating from historical cached data',async () => {
    const { db,fetch } = harness(0,0)
    await expect(assertCurrentFitnessSource(db,'runner',retired)).rejects.toBeInstanceOf(MissingFitnessSourceError)
    const urls = fetch.mock.calls.map(([url]) => new URL(String(url)))
    expect(urls.find(url => url.pathname.includes('platform_connections'))?.searchParams.get('platform')).toBe('eq.garmin')
    expect(urls.find(url => url.pathname.includes('platform_connections'))?.searchParams.get('status')).toBe('eq.active')
  })
  it.each([[1,0],[0,1]])('preserves existing supported Garmin/Apple sources (%i,%i)',async (garmin,apple) => {
    await expect(assertCurrentFitnessSource(harness(garmin,apple).db,'runner',retired)).resolves.toBeUndefined()
  })
  it('does not turn a database failure into a missing-source success',async () => {
    await expect(assertCurrentFitnessSource(harness(0,0,true).db,'runner',retired)).rejects.toThrow('Failed to verify supported data source')
  })
  it('does not change source eligibility for unaffected users',async () => {
    const { db,fetch } = harness(0,0)
    await assertCurrentFitnessSource(db,'runner',{})
    expect(fetch).not.toHaveBeenCalled()
  })
})
