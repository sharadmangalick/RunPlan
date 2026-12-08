import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ session:vi.fn(),operations:vi.fn(),recover:vi.fn(),requeue:vi.fn() }))
vi.mock('@/lib/supabase-server',() => ({ createServerClient:mocks.session,createAdminClient:() => ({}) }))
vi.mock('@/lib/data/recovery',() => ({ getRecoveryOperations:mocks.operations,recoverEmail:mocks.recover,requeueUpload:mocks.requeue }))
import { GET,POST } from '@/app/api/admin/reliability/route'
const id = '00000000-0000-0000-0000-000000000001'
const request = (body:object,origin = 'https://example.com') => new NextRequest('https://example.com/api/admin/reliability',{
  method:'POST',headers:{ 'content-type':'application/json',origin },body:JSON.stringify(body),
})
beforeEach(() => { vi.clearAllMocks();mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:{ id:'admin',email:'smangalick@gmail.com' } },error:null }) } }) })
afterEach(() => { vi.restoreAllMocks() })
describe('private reliability controls',() => {
  it.each([null,{ id:'other',email:'runner@example.com' }])('rejects unauthorized users before reading or mutating operational state: %j',async user => {
    mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user },error:null }) } })
    expect((await GET()).status).toBe(user ? 403 : 401)
    const response = await POST(request({ action:'retry_email',id,reason:'Investigated failure' }))
    expect(response.status).toBe(user ? 403 : 401)
    expect(mocks.operations).not.toHaveBeenCalled();expect(mocks.recover).not.toHaveBeenCalled()
  })
  it('rejects cross-origin mutations and requests without an investigation reason',async () => {
    expect((await POST(request({ action:'retry_email',id,reason:'Investigated failure' },'https://other.example'))).status).toBe(403)
    expect((await POST(request({ action:'retry_email',id,reason:'' }))).status).toBe(400)
    expect(mocks.recover).not.toHaveBeenCalled()
  })
  it('queues an explicit repaired upload with the verified administrator identity, not a caller-supplied actor',async () => {
    const response = await POST(request({ action:'retry_upload',id,kind:'garmin',reason:'Parser fix deployed',actorId:'spoofed' }))
    expect(response.status).toBe(200)
    expect(mocks.requeue).toHaveBeenCalledWith({},'garmin',id,'admin','Parser fix deployed')
    expect(await response.json()).toMatchObject({ status:'queued' })
  })
  it('passes verification evidence only to the non-sending receipt reconciliation path',async () => {
    mocks.recover.mockResolvedValue({ status:'verified',messageId:'receipt' })
    expect((await POST(request({ action:'verify_email',id,reason:'Checked provider record',providerId:'receipt' }))).status).toBe(200)
    expect(mocks.recover).toHaveBeenCalledWith({},'admin',id,'Checked provider record','receipt')
  })
})
