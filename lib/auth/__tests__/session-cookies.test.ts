import { describe, expect, it } from 'vitest'
import { createServerClient, stringToBase64URL } from '@supabase/ssr'
import { normalizeSessionCookies } from '../session-cookies'

describe('existing session compatibility', () => {
  it('lets the maintained auth SDK verify a legacy session and remove its chunks on sign-out', async () => {
    const user = { id:'00000000-0000-0000-0000-000000000001',email:'runner@example.com',aud:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z' }
    const token = `${stringToBase64URL(JSON.stringify({ alg:'HS256',typ:'JWT' }))}.${stringToBase64URL(JSON.stringify({ sub:user.id,exp:2000000000,email:user.email }))}.c2lnbmF0dXJl`
    const value = JSON.stringify([token,'refresh',null,null])
    const cookies = [{ name:'sb-example-auth-token.0',value:value.slice(0,40) },{ name:'sb-example-auth-token.1',value:value.slice(40) }]
    const removed:string[] = []
    const db = createServerClient('https://example.supabase.co','anon',{
      cookies:{ getAll:() => normalizeSessionCookies(cookies),setAll:values => { values.filter(item => item.options.maxAge === 0).forEach(item => removed.push(item.name)) } },
      global:{ fetch:async (url,options) => {
        expect(new Headers(options?.headers).get('authorization')).toBe(`Bearer ${token}`)
        return String(url).includes('/logout') ? new Response(null,{ status:204 }) : new Response(JSON.stringify(user),{ headers:{ 'content-type':'application/json' } })
      } },
    })
    expect((await db.auth.getUser()).data.user?.id).toBe(user.id)
    expect((await db.auth.signOut()).error).toBeNull()
    expect(removed).toEqual(expect.arrayContaining(['sb-example-auth-token.0','sb-example-auth-token.1']))
  })
  it('adapts chunked auth-helper sessions without discarding chunks needed for cleanup', () => {
    const token = `header.${stringToBase64URL(JSON.stringify({ sub:'user',exp:2000000000,email:'runner@example.com' }))}.signature`
    const serialized = JSON.stringify([token,'refresh',null,null])
    const original = [{ name:'sb-example-auth-token.0',value:serialized.slice(0,40) },{ name:'sb-example-auth-token.1',value:serialized.slice(40) }]
    const cookies = normalizeSessionCookies(original)
    expect(cookies.slice(0,2)).toEqual(original)
    expect(JSON.parse(cookies[2].value)).toMatchObject({ access_token:token,refresh_token:'refresh',expires_at:2000000000,user:{ id:'user' } })
  })
  it('leaves modern encoded session cookies and unrelated cookies unchanged', () => {
    const cookies = [{ name:'sb-example-auth-token',value:`base64-${stringToBase64URL(JSON.stringify({ access_token:'token',refresh_token:'refresh' }))}` },{ name:'preference',value:'on' }]
    expect(normalizeSessionCookies(cookies)).toEqual(cookies)
  })
})
