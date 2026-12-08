import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { freshConnectionTokens } from '../refresh'
import { freshGarminTokens } from '../garmin/tokens'
import { GarminAdapter } from '../garmin/adapter'
import type { PlatformTokens } from '../interface'

vi.mock('@/lib/encryption',() => ({ decryptTokens:(value:string) => JSON.parse(value),encryptTokens:(value:unknown) => ({ tokens_encrypted:JSON.stringify(value),iv:'iv' }) }))
const tokens = { access_token:'old',refresh_token:'old-refresh',expires_at:0,user_id:'routing-id',token_type:'Bearer' }
function harness(initial:PlatformTokens = tokens) {
  const state = { owner:'',stored:initial,failSave:false,saved:0 }
  const fetch = vi.fn(async (url:RequestInfo | URL,options?:RequestInit) => {
    const input = options?.body ? JSON.parse(String(options.body)) : {}
    const json = (body:unknown,status=200) => new Response(JSON.stringify(body),{ status })
    if (String(url).includes('acquire_fitness_lease')) {
      if (state.owner) return json(false)
      state.owner = input.p_owner;return json(true)
    }
    if (String(url).includes('release_fitness_lease')) { if (state.owner === input.p_owner) state.owner = '';return new Response(null,{ status:204 }) }
    if (String(url).includes('save_refreshed_fitness_tokens')) {
      if (state.failSave) return json({ message:'write rejected' },400)
      state.stored = JSON.parse(input.p_tokens_encrypted);state.saved++;return new Response(null,{ status:204 })
    }
    return json({ tokens_encrypted:JSON.stringify(state.stored),iv:'iv',status:'active',platform:'garmin' })
  })
  return { db:createClient('https://example.supabase.co','test',{ global:{ fetch } }),state }
}
afterEach(() => vi.restoreAllMocks())
const valid = (value:PlatformTokens) => value.expires_at * 1000 > Date.now() + 300000
const expires = () => Math.floor(Date.now() / 1000) + 3600
describe('cross-request OAuth rotation', () => {
  it('refreshes once and rereads persisted credentials for a concurrent stale caller', async () => {
    const { db,state } = harness()
    const refresh = vi.fn(async (current:typeof tokens) => ({ ...current,access_token:'new',refresh_token:'new-refresh',expires_at:expires() }))
    const results = await Promise.all(Array.from({ length:2 },() => freshConnectionTokens(db,'user','connection','garmin',valid,refresh)))
    expect(refresh).toHaveBeenCalledOnce()
    expect(state.saved).toBe(1)
    expect(results.map(value => value.access_token)).toEqual(['new','new'])
    expect(state.owner).toBe('')
  })
  it('does not return unpersisted credentials and releases a failed refresh claim', async () => {
    const { db,state } = harness()
    state.failSave = true
    await expect(freshConnectionTokens(db,'user','connection','garmin',valid,async current => ({ ...current,expires_at:expires() }))).rejects.toThrow('Failed to persist')
    expect(state.stored.access_token).toBe('old')
    expect(state.owner).toBe('')
  })
  it('preserves Garmin routing identities across rotations', async () => {
    const garmin = { access_token:'old',refresh_token:'refresh',expires_at:0,user_id:'routing-id',token_type:'Bearer' }
    const first = harness(garmin)
    vi.spyOn(GarminAdapter.prototype,'refreshTokens').mockResolvedValue({ success:true,tokens:{ ...garmin,user_id:'',expires_at:expires() } })
    expect((await freshGarminTokens(first.db,'user','connection')).user_id).toBe('routing-id')
  })
})
