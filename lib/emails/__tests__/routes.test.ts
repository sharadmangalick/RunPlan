import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ admin:vi.fn(),session:vi.fn(),deliver:vi.fn(),resume:vi.fn(),recover:vi.fn(),sync:vi.fn(),context:vi.fn(),welcome:vi.fn(),after:vi.fn() }))
vi.mock('@/lib/supabase-server',() => ({ createAdminClient:mocks.admin,createServerClient:mocks.session }))
vi.mock('@/lib/emails/delivery',() => ({ deliverEmail:mocks.deliver,resumeEmail:mocks.resume,recoverPendingEmails:mocks.recover }))
vi.mock('@/lib/emails/welcome',() => ({ sendWelcomeEmails:mocks.welcome }))
vi.mock('@/lib/data/sync',() => ({ syncUserFitnessData:mocks.sync }))
vi.mock('@/lib/training/context',() => ({ getTrainingContext:mocks.context,MissingTrainingConfigError:class extends Error {} }))
vi.mock('@/lib/training/first-week-emailer',() => ({ generateFirstWeekEmailHtml:() => '<html>First plan</html>',generateFirstWeekEmailSubject:() => 'First plan' }))
vi.mock('next/server',async importOriginal => {
  const original = await importOriginal<typeof import('next/server')>()
  return { ...original,after:mocks.after }
})

import { POST as firstWeek } from '@/app/api/send-first-week-email/route'
import { POST as welcome } from '@/app/api/send-welcome-email/route'
import { GET as nudge } from '@/app/api/cron/onboarding-nudge/route'
import { POST as migration } from '@/app/api/migration/notify-garmin/route'
import { GET as callback } from '@/app/auth/callback/route'
import { GET as recovery } from '@/app/api/cron/recover-emails/route'

const profile = { id:'user',email:'registered@example.com',name:'Stored name',onboarding_status:'not_started',created_at:new Date().toISOString() }
let state:{ profiles:typeof profile[]; failQuery:boolean; activeGarmin:boolean }
let registration:ReturnType<typeof vi.spyOn>
const req = (path:string,body?:object,headers?:Record<string,string>) => new NextRequest(`https://example.com${path}`,{
  ...(body ? { method:'POST',body:JSON.stringify(body) } : {}),headers,
})
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console,'error').mockImplementation(() => {})
  state = { profiles:[{ ...profile }],failQuery:false,activeGarmin:false }
  const fetch = vi.fn(async (url:RequestInfo | URL) => {
    const path = new URL(String(url))
    const data = state.failQuery ? { message:'database unavailable' }
      : path.pathname.endsWith('user_profiles') ? state.profiles
        : path.pathname.endsWith('platform_connections') ? (path.searchParams.get('status') === 'eq.active' && !state.activeGarmin ? [] : [{ id:'connection',user_id:'user' }]) : []
    return new Response(JSON.stringify(data),{ status:state.failQuery ? 500 : 200,headers:{ 'content-type':'application/json' } })
  })
  const db = createClient('https://example.supabase.co','test',{ global:{ fetch } })
  registration = vi.spyOn(db.auth.admin,'getUserById').mockResolvedValue({ data:{ user:{ id:'user',email:profile.email,created_at:new Date().toISOString(),app_metadata:{},user_metadata:{},aud:'authenticated' } },error:null })
  mocks.admin.mockReturnValue(db)
  mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:{ id:'user' } },error:null }) } })
  mocks.deliver.mockResolvedValue({ status:'sent',messageId:'receipt' })
  mocks.welcome.mockResolvedValue({ status:'sent',messageId:'receipt' })
})
afterEach(() => { vi.restoreAllMocks();vi.unstubAllEnvs() })
describe('shared delivery endpoints',() => {
  it('rejects unauthenticated first-week requests before touching the delivery queue',async () => {
    mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:null },error:null }) } })
    expect((await firstWeek()).status).toBe(401)
    expect(mocks.admin).not.toHaveBeenCalled()
  })
  it.each(['sent','skipped'] as const)('returns a persisted first-week %s receipt without re-syncing or generating content',async status => {
    mocks.resume.mockResolvedValue({ status,messageId:'saved-receipt' })
    const result = await firstWeek()
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ success:true,skipped:status === 'skipped',messageId:'saved-receipt' })
    expect(mocks.resume).toHaveBeenCalledWith(expect.anything(),'user','first_week')
    expect(mocks.sync).not.toHaveBeenCalled()
    expect(mocks.deliver).not.toHaveBeenCalled()
  })
  it('does not report a concurrent first-week delivery as successfully sent',async () => {
    mocks.resume.mockResolvedValue({ status:'busy',messageId:null })
    const result = await firstWeek()
    expect(result.status).toBe(503)
    expect(await result.json()).toMatchObject({ success:false,messageId:null })
    expect(mocks.sync).not.toHaveBeenCalled()
  })
  it('surfaces receipt lookup failures without generating a replacement first-week email',async () => {
    mocks.resume.mockRejectedValue(new Error('history unavailable'))
    expect((await firstWeek()).status).toBe(503)
    expect(mocks.sync).not.toHaveBeenCalled()
  })
  it('creates new first-week mail through the shared engine for the verified user only',async () => {
    state.activeGarmin = true
    mocks.resume.mockResolvedValue(null)
    mocks.context.mockResolvedValue({ profile,config:{},analysis:{},plan:{},platformData:{} })
    const response = await firstWeek()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success:true,messageId:'receipt' })
    expect(mocks.sync).toHaveBeenCalledWith(expect.anything(),'user')
    expect(mocks.deliver).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({ userId:'user',type:'first_week',payload:expect.objectContaining({ to:profile.email }) }))
  })
  it('derives welcome identity and content from persisted registration, not caller-supplied values',async () => {
    const result = await welcome(req('/api/send-welcome-email',{ email:profile.email,name:'Spoofed name',user_id:'other-user' }))
    expect(result.status).toBe(200)
    expect(registration).toHaveBeenCalledWith('user')
    expect(mocks.welcome).toHaveBeenCalledWith(expect.anything(),{ id:'user',email:profile.email,name:profile.name })
  })
  it('cannot send a welcome message to an arbitrary, unregistered address',async () => {
    state.profiles = []
    expect((await welcome(req('/api/send-welcome-email',{ email:'arbitrary@example.com' }))).status).toBe(404)
    expect(mocks.welcome).not.toHaveBeenCalled()
  })
  it('rejects a mutable profile address that does not match the authoritative auth registration',async () => {
    state.profiles[0].email = 'changed@example.com'
    expect((await welcome(req('/api/send-welcome-email',{ email:'changed@example.com' }))).status).toBe(404)
    expect(mocks.welcome).not.toHaveBeenCalled()
  })
  it('surfaces an unfinished welcome or admin receipt instead of returning success',async () => {
    mocks.welcome.mockRejectedValue(new Error('receipt persistence failed'))
    expect((await welcome(req('/api/send-welcome-email',{ email:profile.email }))).status).toBe(503)
  })
  it('requires an exact nonempty cron credential for both lifecycle cron senders',async () => {
    for (const secret of ['', 'secret']) {
      vi.stubEnv('CRON_SECRET',secret)
      for (const route of [nudge,migration,recovery]) expect((await route(req('/api/cron',{},{ authorization:'Bearer wrong' }))).status).toBe(401)
    }
    expect(mocks.admin).not.toHaveBeenCalled()
  })
  it('only counts confirmed nudge sends and surfaces shared delivery failures',async () => {
    vi.stubEnv('CRON_SECRET','secret')
    state.profiles[0].created_at = new Date(Date.now() - 50 * 3600000).toISOString()
    mocks.deliver.mockResolvedValueOnce({ status:'skipped',messageId:null }).mockRejectedValueOnce(new Error('receipt persistence failed'))
    const request = () => req('/api/cron/onboarding-nudge',undefined,{ authorization:'Bearer secret' })
    expect(await (await nudge(request())).json()).toMatchObject({ connect_nudges:0,skipped:1,errors:0 })
    const failed = await nudge(request())
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ connect_nudges:0,errors:1 })
  })
  it('does not count a failed migration provider/receipt as a successful notification',async () => {
    vi.stubEnv('CRON_SECRET','secret')
    mocks.deliver.mockRejectedValue(new Error('provider rejected delivery'))
    const response = await migration(req('/api/migration/notify-garmin',{}, { authorization:'Bearer secret' }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ sent:0,failed:1 })
  })
  it('reports operator-review/recovery failures to the scheduler without exposing queued content',async () => {
    vi.stubEnv('CRON_SECRET','secret')
    mocks.recover.mockResolvedValue({ sent:1,skipped:0,failed:1,deferred:0,errors:['Operator review required'] })
    const response = await recovery(req('/api/cron/recover-emails',undefined,{ authorization:'Bearer secret' }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ results:{ sent:1,failed:1 } })
  })
  it('keeps OAuth welcome work alive after the redirect without a server self-HTTP request',async () => {
    const tasks:Array<() => Promise<void>> = []
    mocks.after.mockImplementation(task => tasks.push(task))
    mocks.session.mockResolvedValue({ auth:{ exchangeCodeForSession:async () => ({ data:{ user:{ id:'trusted-user',email:profile.email,created_at:new Date().toISOString(),user_metadata:{ name:profile.name } } } }) } })
    const response = await callback(req('/auth/callback?code=verified-code'))
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://example.com/dashboard')
    expect(mocks.welcome).not.toHaveBeenCalled()
    expect(tasks).toHaveLength(1)
    await tasks[0]()
    expect(mocks.welcome).toHaveBeenCalledWith(expect.anything(),{ id:'trusted-user',email:profile.email,name:profile.name })
  })
  it('exchanges recovery codes before redirecting to password reset, without welcome mail',async () => {
    const exchange = vi.fn().mockResolvedValue({ data:{ user:{ id:'trusted-user' } },error:null })
    mocks.session.mockResolvedValue({ auth:{ exchangeCodeForSession:exchange } })
    const response = await callback(req('/auth/callback?code=recovery-code&next=/reset-password'))
    expect(exchange).toHaveBeenCalledWith('recovery-code')
    expect(response.headers.get('location')).toBe('https://example.com/reset-password')
    expect(mocks.after).not.toHaveBeenCalled()
    expect(mocks.welcome).not.toHaveBeenCalled()
  })
  it.each(['/auth/callback?next=/reset-password','/auth/callback?error=access_denied&next=/reset-password'])('handles missing or provider-rejected recovery links without an exchange: %s',async path => {
    const response = await callback(req(path))
    expect(response.headers.get('location')).toBe('https://example.com/forgot-password?error=invalid_link')
    expect(mocks.session).not.toHaveBeenCalled()
  })
  it('handles expired recovery codes and does not redirect an existing session into password reset',async () => {
    mocks.session.mockResolvedValue({ auth:{ exchangeCodeForSession:async () => ({ data:{ user:null },error:{ message:'Expired code' } }) } })
    const response = await callback(req('/auth/callback?code=expired&next=/reset-password'))
    expect(response.headers.get('location')).toBe('https://example.com/forgot-password?error=invalid_link')
  })
  it('ignores arbitrary callback redirect destinations',async () => {
    mocks.session.mockResolvedValue({ auth:{ exchangeCodeForSession:async () => ({ data:{ user:{ id:'user',created_at:'2020-01-01' } },error:null }) } })
    const response = await callback(req('/auth/callback?code=verified&next=https://other.example'))
    expect(response.headers.get('location')).toBe('https://example.com/dashboard')
  })
})
