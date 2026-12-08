import { beforeEach,describe,expect,it,vi } from 'vitest'
const mocks = vi.hoisted(() => ({ session:vi.fn(),context:vi.fn(),render:vi.fn() }))
vi.mock('@/lib/supabase-server',() => ({ createServerClient:mocks.session,createAdminClient:() => ({}) }))
vi.mock('@/lib/training/context',() => ({ getTrainingContext:mocks.context,MissingTrainingConfigError:class extends Error {} }))
vi.mock('@/lib/training/emailer',() => ({ generateEmailHtml:mocks.render }))
import { GET } from '@/app/api/preview-email/route'
beforeEach(() => { vi.clearAllMocks();mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:{ id:'verified-user' } },error:null }) } });mocks.render.mockReturnValue('<html><body>Plan</body></html>') })
describe('trustworthy email previews',() => {
  it('uses the verified user shared plan snapshot including actual data and freshness',async () => {
    const context = { profile:{ distance_unit:'mi' },config:{},analysis:{},plan:{},platformData:{},insights:[],dataFreshness:{ status:'processing' } }
    mocks.context.mockResolvedValue(context)
    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('x-runplan-preview')).toBe('personal')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(mocks.context).toHaveBeenCalledWith({},'verified-user')
    expect(mocks.render).toHaveBeenCalledWith(context.profile,context.config,context.analysis,context.plan,context.platformData,undefined,'garmin','mi',[],undefined,context.dataFreshness)
  })
  it('does not silently replace a failed personal plan with sample or stale cached content',async () => {
    const error = vi.spyOn(console,'error').mockImplementation(() => {})
    try {
      mocks.context.mockRejectedValue(new Error('Canonical import status unavailable'))
      const response = await GET()
      expect(response.status).toBe(503)
      expect(mocks.render).not.toHaveBeenCalled()
    } finally { error.mockRestore() }
  })
  it('labels unauthenticated sample content explicitly instead of presenting it as a personal plan',async () => {
    mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:null },error:null }) } })
    const response = await GET()
    expect(response.headers.get('x-runplan-preview')).toBe('sample')
    expect(await response.text()).toContain('not your personal training plan or fitness data')
    expect(mocks.context).not.toHaveBeenCalled()
  })
})
