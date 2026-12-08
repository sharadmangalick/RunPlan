import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
const mocks = vi.hoisted(() => ({ resume:vi.fn(),verify:vi.fn(),acquire:vi.fn(),release:vi.fn() }))
vi.mock('@/lib/emails/delivery',async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/emails/delivery')>()
  return { ...original,resumeEmail:mocks.resume }
})
vi.mock('@/lib/emails/provider',() => ({ verifyEmailReceipt:mocks.verify }))
vi.mock('@/lib/data/leases',() => ({ acquireLease:mocks.acquire,releaseLease:mocks.release }))
import { recoverEmail } from '../recovery'
const payload = { from:'sender@example.com',to:'runner@example.com',subject:'Plan',html:'original content' }
function harness() {
  const state = { delivery:{ id:'claim',user_id:'user',message_type:'weekly',status:'pending',provider_id:null as string | null,first_attempt_at:new Date().toISOString(),payload },optedIn:true,failAudit:false,auditStatus:'',completed:0 }
  const fetch = vi.fn(async (url:RequestInfo | URL,options?:RequestInit) => {
    const path = new URL(String(url)).pathname
    const json = (value:unknown,status=200) => new Response(JSON.stringify(value),{ status,headers:{ 'content-type':'application/json' } })
    if (path.endsWith('email_deliveries')) return json(state.delivery)
    if (path.endsWith('training_configs')) return json([{ email_enabled:state.optedIn }])
    if (path.endsWith('fitness_recovery_audit')) {
      if (options?.method === 'POST') return state.failAudit ? json({ message:'audit unavailable' },500) : json({ id:'audit' })
      state.auditStatus = JSON.parse(String(options?.body)).status
      return new Response(null,{ status:204 })
    }
    if (path.endsWith('complete_fitness_email')) { state.completed++;state.delivery.status = 'sent';return new Response(null,{ status:204 }) }
    throw new Error('Unexpected recovery request')
  })
  return { state,db:createClient('https://example.supabase.co','test',{ global:{ fetch } }) }
}
beforeEach(() => { vi.clearAllMocks();mocks.acquire.mockResolvedValue('owner');mocks.release.mockResolvedValue(undefined);mocks.resume.mockResolvedValue({ status:'sent',messageId:'receipt' });mocks.verify.mockResolvedValue(undefined) })
afterEach(() => { vi.restoreAllMocks() })
describe('audited recovery',() => {
  it('refuses an older ambiguous retry without posting any mail or rewriting its claim',async () => {
    const { state,db } = harness();state.delivery.first_attempt_at = new Date(Date.now() - 24 * 3600000).toISOString()
    await expect(recoverEmail(db,'admin','claim','Investigated failure')).rejects.toThrow('Safe retry window expired')
    expect(mocks.resume).not.toHaveBeenCalled();expect(state.completed).toBe(0)
  })
  it('does not bypass training-email opt-out during an administrator retry',async () => {
    const { state,db } = harness();state.optedIn = false
    await expect(recoverEmail(db,'admin','claim','Investigated failure')).rejects.toThrow('disabled')
    expect(mocks.resume).not.toHaveBeenCalled()
  })
  it('audits a safe retry and fences it to the selected frozen delivery ID',async () => {
    const { state,db } = harness()
    expect(await recoverEmail(db,'admin','claim','Transient outage repaired')).toMatchObject({ status:'sent' })
    expect(mocks.resume).toHaveBeenCalledWith(db,'user','weekly','claim')
    expect(state.auditStatus).toBe('succeeded')
  })
  it('reconciles an older exact provider receipt without attempting another send',async () => {
    const { state,db } = harness();state.delivery.first_attempt_at = new Date(Date.now() - 48 * 3600000).toISOString()
    expect(await recoverEmail(db,'admin','claim','Checked provider record','receipt')).toMatchObject({ status:'verified' })
    expect(mocks.verify).toHaveBeenCalledWith('receipt',payload,state.delivery.first_attempt_at)
    expect(state.completed).toBe(1);expect(state.auditStatus).toBe('succeeded')
    expect(mocks.resume).not.toHaveBeenCalled();expect(mocks.release).toHaveBeenCalled()
  })
  it('leaves the claim unresolved and records a failed audit if provider evidence does not match',async () => {
    const { state,db } = harness();mocks.verify.mockRejectedValue(new Error('Receipt does not match'))
    await expect(recoverEmail(db,'admin','claim','Checked provider record','wrong-receipt')).rejects.toThrow('does not match')
    expect(state.completed).toBe(0);expect(state.auditStatus).toBe('failed')
    expect(state.delivery.status).toBe('pending');expect(mocks.resume).not.toHaveBeenCalled()
  })
  it('will not mutate a delivery when the recovery audit cannot be persisted',async () => {
    const { state,db } = harness();state.failAudit = true
    await expect(recoverEmail(db,'admin','claim','Checked provider record','receipt')).rejects.toThrow('recovery intent')
    expect(mocks.verify).not.toHaveBeenCalled();expect(mocks.resume).not.toHaveBeenCalled();expect(state.completed).toBe(0)
  })
})
