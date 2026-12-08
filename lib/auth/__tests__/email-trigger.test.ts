import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeEmailTrigger } from '../email-trigger'
const auth = vi.hoisted(() => ({ getUser:vi.fn() }))
vi.mock('@/lib/supabase-server',() => ({ createServerClient:() => ({ auth }) }))
const self = '00000000-0000-0000-0000-000000000001'
const other = '00000000-0000-0000-0000-000000000002'
const request = (body:unknown, headers = {}) => new NextRequest('https://example.com/api/cron/send-emails',{ method:'POST',headers:{ 'content-type':'application/json','x-manual-trigger':'true',...headers },body:JSON.stringify(body) })
afterEach(() => { vi.unstubAllEnvs();vi.clearAllMocks() })
describe('weekly email authorization', () => {
  it('does not accept an unauthenticated manual header', async () => {
    auth.getUser.mockResolvedValue({ data:{ user:null },error:null })
    expect((await authorizeEmailTrigger(request({ user_id:self })) as NextResponse).status).toBe(401)
  })
  it('preserves authenticated self-send but rejects cross-user and send-all requests', async () => {
    auth.getUser.mockResolvedValue({ data:{ user:{ id:self,email:'runner@example.com' } },error:null })
    expect(await authorizeEmailTrigger(request({ user_id:self }))).toEqual({ userId:self })
    for (const body of [{ user_id:other },{ send_all:true }]) expect((await authorizeEmailTrigger(request(body)) as NextResponse).status).toBe(403)
    expect((await authorizeEmailTrigger(request({ user_id:'invalid' })) as NextResponse).status).toBe(400)
  })
  it('allows the established administrator to target another user or all users', async () => {
    auth.getUser.mockResolvedValue({ data:{ user:{ id:self,email:'smangalick@gmail.com' } },error:null })
    expect(await authorizeEmailTrigger(request({ user_id:other }))).toEqual({ userId:other })
    expect(await authorizeEmailTrigger(request({ send_all:true }))).toEqual({ userId:'__all__' })
  })
  it('requires an explicitly configured exact cron bearer secret', async () => {
    vi.stubEnv('CRON_SECRET','')
    expect((await authorizeEmailTrigger(new NextRequest('https://example.com')) as NextResponse).status).toBe(401)
    vi.stubEnv('CRON_SECRET','configured')
    expect(await authorizeEmailTrigger(new NextRequest('https://example.com',{ headers:{ authorization:'Bearer configured' } }))).toEqual({ userId:null })
    expect((await authorizeEmailTrigger(new NextRequest('https://example.com',{ headers:{ authorization:'configured' } })) as NextResponse).status).toBe(401)
  })
})
