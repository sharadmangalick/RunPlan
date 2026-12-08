import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { deliverWeeklyEmail, resumeWeeklyEmail } from '../delivery'

const input = { userId:'user',timeZone:'UTC',platform:'garmin',payload:{ from:'sender@example.com',to:'runner@example.com',subject:'Plan',html:'original content' } }
function harness() {
  const state:{ leased:boolean; delivery:Record<string,unknown> | null; history:number; failReceipt:boolean } = { leased:false,delivery:null,history:0,failReceipt:false }
  const requests:Array<{ key:string | null; body:string }> = []
  const provider = vi.fn(async (_url:unknown,options?:RequestInit) => {
    requests.push({ key:new Headers(options?.headers).get('idempotency-key'),body:String(options?.body) })
    return new Response(JSON.stringify({ id:'same-provider-receipt' }))
  })
  const json = (value:unknown,status=200) => new Response(JSON.stringify(value),{ status,headers:{ 'content-type':'application/json' } })
  const fetch = vi.fn(async (url:RequestInfo | URL,options?:RequestInit) => {
    const path = new URL(String(url))
    if (path.pathname.endsWith('acquire_fitness_lease')) { if (state.leased) return json(false);state.leased = true;return json(true) }
    if (path.pathname.endsWith('release_fitness_lease')) { state.leased = false;return new Response(null,{ status:204 }) }
    if (path.pathname.endsWith('complete_fitness_email')) {
      if (state.failReceipt) { state.failReceipt = false;return json({ message:'receipt unavailable' },500) }
      state.delivery = { ...state.delivery,status:'sent',payload:null };state.history++;return new Response(null,{ status:204 })
    }
    if (path.pathname.endsWith('email_history')) return json(state.history ? [{ id:'history' }] : [])
    if (options?.method === 'POST') {
      state.delivery = { ...JSON.parse(String(options.body)),id:'delivery',first_attempt_at:new Date().toISOString(),status:'pending' }
      return json(state.delivery)
    }
    return json(state.delivery && (!path.searchParams.has('status') || state.delivery.status === 'pending') ? [state.delivery] : [])
  })
  vi.stubGlobal('fetch',provider)
  vi.stubEnv('RESEND_API_KEY','test-key')
  return { db:createClient('https://example.supabase.co','test',{ global:{ fetch } }),state,requests,provider }
}
afterEach(() => { vi.unstubAllGlobals();vi.unstubAllEnvs() })
describe('weekly delivery idempotency', () => {
  it('refuses both newly prepared and frozen pending Strava deliveries without contacting the email provider',async () => {
    const { db,state,provider } = harness()
    await expect(deliverWeeklyEmail(db,{ ...input,platform:'strava' })).rejects.toThrow('Strava delivery is retired')
    expect(state.delivery).toBeNull()
    state.delivery = { id:'legacy',platform:'strava',status:'pending',payload:input.payload,delivery_key:'legacy',first_attempt_at:new Date().toISOString() }
    await expect(resumeWeeklyEmail(db,input.userId)).rejects.toThrow('Retired Strava delivery requires operator reconciliation')
    expect(provider).not.toHaveBeenCalled()
    expect(state.history).toBe(0)
    expect(state.leased).toBe(false)
  })
  it('sends once when two independent requests overlap', async () => {
    const { db,state,requests } = harness()
    const outcomes = await Promise.all([deliverWeeklyEmail(db,input),deliverWeeklyEmail(db,input)])
    expect(outcomes.sort()).toEqual(['sent','skipped'])
    expect(requests).toHaveLength(1)
    expect(state.history).toBe(1)
  })
  it('reuses the original key and frozen content after acceptance but failed receipt persistence', async () => {
    const { db,state,requests } = harness()
    state.failReceipt = true
    await expect(deliverWeeklyEmail(db,input)).rejects.toThrow('receipt persistence failed')
    expect(state.delivery?.status).toBe('pending')
    expect(await resumeWeeklyEmail(db,input.userId)).toBe('sent')
    expect(requests).toHaveLength(2)
    expect(requests[0]).toEqual(requests[1])
    expect(state.history).toBe(1)
    expect(state.delivery?.payload).toBeNull()
  })
  it('does not prepare a new delivery while looking for pending receipts', async () => {
    const { db,provider,state } = harness()
    expect(await resumeWeeklyEmail(db,input.userId)).toBeNull()
    expect(provider).not.toHaveBeenCalled()
    expect(state.delivery).toBeNull()
  })
  it('does not blind-retry an ambiguous send beyond the provider idempotency window', async () => {
    const { db,state,provider } = harness()
    state.failReceipt = true
    await expect(deliverWeeklyEmail(db,input)).rejects.toThrow('receipt persistence failed')
    state.delivery!.first_attempt_at = new Date(Date.now() - 24 * 3600000).toISOString()
    await expect(deliverWeeklyEmail(db,input)).rejects.toThrow('operator review required')
    expect(provider).toHaveBeenCalledOnce()
  })
})
