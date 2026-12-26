import { afterEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { deliverEmail,deliverWeeklyEmail,resumeEmail,resumeWeeklyEmail,recoverPendingEmails,type EmailType } from '../delivery'
import { sendWelcomeEmails } from '../welcome'

const input = { userId:'user',timeZone:'UTC',platform:'garmin',payload:{ from:'sender@example.com',to:'runner@example.com',subject:'Plan',html:'original content' } }
interface Stored {
  id:string; user_id:string; delivery_key:string; platform:string; message_type:EmailType; status:string
  first_attempt_at:string; payload:typeof input.payload | null; provider_id:string | null; last_error?:string
}
interface History { id:string; user_id:string; platform:string; message_type:EmailType | null; status:string; sent_at:string; error_message?:string }
function harness() {
  const state = { leases:new Set<string>(),deliveries:new Map<string,Stored>(),history:[] as History[],failReceipt:false,failHistory:false,planOptIn:true,suppressed:false,failSuppression:false,email:input.payload.to }
  const requests:Array<{ key:string | null; body:string }> = []
  const provider = vi.fn(async (_url:unknown,options?:RequestInit) => {
    const key = new Headers(options?.headers).get('idempotency-key')
    requests.push({ key,body:String(options?.body) })
    return new Response(JSON.stringify({ id:`receipt:${key}` }))
  })
  const json = (value:unknown,status=200,headers = {}) => new Response(JSON.stringify(value),{ status,headers:{ 'content-type':'application/json',...headers } })
  function matches(row:object,params:URLSearchParams) {
    return Object.entries(row).every(([key,value]) => {
      const filter = params.get(key)
      if (!filter) return true
      if (filter.startsWith('eq.')) return String(value) === filter.slice(3)
      if (filter.startsWith('neq.')) return String(value) !== filter.slice(4)
      if (filter.startsWith('in.(')) return filter.slice(4,-1).split(',').includes(String(value))
      if (filter.startsWith('gte.')) return String(value) >= filter.slice(4)
      if (filter.startsWith('lt.')) return String(value) < filter.slice(3)
      return true
    })
  }
  const fetch = vi.fn(async (url:RequestInfo | URL,options?:RequestInit) => {
    const path = new URL(String(url)),body = options?.body ? JSON.parse(String(options.body)) : {}
    if (path.pathname.endsWith('acquire_fitness_lease')) {
      if (state.leases.has(body.p_key)) return json(false)
      state.leases.add(body.p_key);return json(true)
    }
    if (path.pathname.endsWith('release_fitness_lease')) { state.leases.delete(body.p_key);return new Response(null,{ status:204 }) }
    if (path.pathname.endsWith('prepare_fitness_email_send')) return state.failSuppression ? json({ message:'suppression unavailable' },500) : json(!state.suppressed)
    if (path.pathname.endsWith('complete_fitness_email')) {
      if (state.failReceipt) { state.failReceipt = false;return json({ message:'receipt unavailable' },500) }
      const delivery = [...state.deliveries.values()].find(row => row.id === body.p_delivery_id)
      if (!delivery) throw new Error('Missing fixture delivery')
      delivery.status = 'sent';delivery.payload = null;delivery.provider_id = body.p_provider_id
      state.history.push({ id:delivery.id,user_id:delivery.user_id,platform:delivery.platform,message_type:delivery.message_type,status:'sent',sent_at:new Date().toISOString() })
      return new Response(null,{ status:204 })
    }
    if (path.pathname.endsWith('training_configs')) return json(state.planOptIn ? [{ user_id:'user' }] : [])
    if (path.pathname.endsWith('user_profiles')) return json([{ email:state.email }])
    if (path.pathname.endsWith('email_history')) {
      if (state.failHistory) return json({ message:'history unavailable' },500)
      const or = path.searchParams.get('or')
      const history = state.history.filter(row => matches(row,path.searchParams)).filter(row => {
        if (!or) return true
        if (or.includes('message_type.eq.')) return row.message_type === or.match(/message_type\.eq\.([^,)]+)/)?.[1]
          || row.message_type === null && row.error_message === or.match(/error_message\.eq\.([^,)]+)/)?.[1]
        return row.message_type === 'weekly' || row.message_type === 'first_week'
          || row.message_type === null && (!or.includes('and(') || ['garmin','strava'].includes(row.platform))
      })
      return json(history.slice(0,Number(path.searchParams.get('limit') || history.length)))
    }
    if (options?.method === 'POST') {
      const delivery:Stored = { ...body,id:body.delivery_key,first_attempt_at:new Date().toISOString(),status:'pending',provider_id:null }
      state.deliveries.set(delivery.delivery_key,delivery)
      return json(delivery)
    }
    const rows = [...state.deliveries.values()].filter(row => matches(row,path.searchParams))
    if (options?.method === 'PATCH') { rows.forEach(row => Object.assign(row,body));return new Response(null,{ status:204 }) }
    const headers = { 'content-range':`*/${rows.length}` }
    if (options?.method === 'HEAD') return new Response(null,{ status:200,headers })
    return json(rows.slice(0,Number(path.searchParams.get('limit') || rows.length)),200,headers)
  })
  vi.stubGlobal('fetch',provider)
  vi.stubEnv('RESEND_API_KEY','test-key')
  const seed = (type:EmailType,overrides:Partial<Stored> = {}) => {
    const key = `${type}:user`
    const row:Stored = { id:key,user_id:'user',delivery_key:key,message_type:type,platform:'garmin',status:'pending',provider_id:null,payload:input.payload,first_attempt_at:new Date().toISOString(),...overrides }
    state.deliveries.set(row.delivery_key,row);return row
  }
  return { db:createClient('https://example.supabase.co','test',{ global:{ fetch } }),state,requests,provider,seed }
}
afterEach(() => { vi.unstubAllGlobals();vi.unstubAllEnvs() })
describe('shared email delivery',() => {
  it('never calls the provider for suppressed recipients or an unavailable suppression decision',async () => {
    const { db,state,provider } = harness()
    state.suppressed = true
    expect(await deliverEmail(db,{ ...input,type:'welcome' })).toMatchObject({ status:'suppressed' })
    state.failSuppression = true
    await expect(resumeEmail(db,'user','welcome')).rejects.toThrow('verify recipient suppression')
    expect(provider).not.toHaveBeenCalled()
  })
  it('never prepares or retries retired scheduler alerts, while preserving normal emails',async () => {
    const { db,requests,seed,state } = harness()
    const alert = { ...input,type:'scheduler_alert' as const,incidentId:'00000000-0000-0000-0000-000000000001' }
    expect(await deliverEmail(db,alert)).toMatchObject({ status:'skipped' })
    expect(state.deliveries.size).toBe(0)
    seed('scheduler_alert')
    expect(await resumeEmail(db,'user','scheduler_alert')).toMatchObject({ status:'skipped' })
    seed('scheduler_alert',{ delivery_key:'old-alert',first_attempt_at:'2026-01-01T00:00:00Z' })
    seed('welcome')
    expect(await recoverPendingEmails(db)).toMatchObject({ sent:1,failed:0,deferred:0 })
    expect(requests).toHaveLength(1)
    expect(requests[0].key).toBe('welcome:user')
  })
  it('never retries a different pending delivery when an operator action targets an outdated claim',async () => {
    const { db,seed,provider } = harness()
    seed('weekly',{ id:'new-claim' })
    await expect(resumeEmail(db,'user','weekly','old-claim')).rejects.toThrow('Pending delivery changed')
    expect(provider).not.toHaveBeenCalled()
  })
  it('awaits both welcome receipts and retries only the unfinished message after a partial failure',async () => {
    const { db,state,requests } = harness()
    const user = { id:'user',email:input.payload.to,name:'Runner <name>' }
    state.failReceipt = true
    await expect(sendWelcomeEmails(db,user)).rejects.toThrow('receipt persistence failed')
    expect(await sendWelcomeEmails(db,user)).toMatchObject({ status:'sent' })
    expect(requests.filter(request => request.key === 'signup_notification:user')).toHaveLength(1)
    expect(requests.filter(request => request.key === 'welcome:user')).toHaveLength(2)
    expect(JSON.parse(requests[0].body).html).toContain('Runner &lt;name&gt;')
    expect(state.history).toHaveLength(2)
  })
  it('refuses newly prepared and frozen retired-provider mail without contacting the provider',async () => {
    const { db,state,provider,seed } = harness()
    await expect(deliverWeeklyEmail(db,{ ...input,platform:'strava' })).rejects.toThrow('Strava delivery is retired')
    expect(state.deliveries.size).toBe(0)
    seed('weekly',{ platform:'strava' })
    await expect(resumeWeeklyEmail(db,'user')).rejects.toThrow('operator reconciliation')
    expect(provider).not.toHaveBeenCalled()
    expect(state.leases.size).toBe(0)
  })
  it.each<EmailType>(['weekly','first_week','welcome','nudge_connect_platform'])('sends %s once across overlapping requests',async type => {
    const { db,state,requests } = harness()
    const results = await Promise.all([deliverEmail(db,{ ...input,type }),deliverEmail(db,{ ...input,type })])
    expect(results.map(result => result.status).sort()).toEqual(['busy','sent'])
    expect(requests).toHaveLength(1)
    expect(state.history).toHaveLength(1)
  })
  it('does not let welcome or one nudge suppress another nudge or a training plan',async () => {
    const { db,requests } = harness()
    for (const type of ['welcome','nudge_connect_platform','nudge_set_goals','weekly'] as const)
      expect((await deliverEmail(db,{ ...input,type })).status).toBe('sent')
    expect(requests).toHaveLength(4)
    expect(new Set(requests.map(request => request.key)).size).toBe(4)
  })
  it('shares a training lock and cooldown between first-week and weekly plans',async () => {
    const { db,requests } = harness()
    const outcomes = await Promise.all([deliverEmail(db,{ ...input,type:'first_week' }),deliverWeeklyEmail(db,input)])
    expect(outcomes[0]).toMatchObject({ status:'sent' })
    expect(outcomes[1]).toBe('skipped')
    expect(await deliverWeeklyEmail(db,input)).toBe('skipped')
    expect(requests).toHaveLength(1)
  })
  it('preserves the frozen key and content after acceptance but failed receipt persistence',async () => {
    const { db,state,requests } = harness()
    state.failReceipt = true
    await expect(deliverEmail(db,{ ...input,type:'first_week' })).rejects.toThrow('receipt persistence failed')
    const result = await deliverEmail(db,{ ...input,type:'first_week',payload:{ ...input.payload,html:'regenerated content' } })
    expect(result.status).toBe('sent')
    expect(requests).toHaveLength(2)
    expect(requests[0]).toEqual(requests[1])
    expect(state.history).toHaveLength(1)
    expect([...state.deliveries.values()][0].payload).toBeNull()
  })
  it('preserves the deployed weekly key and reuses an existing pending weekly payload',async () => {
    const { db,seed,requests } = harness()
    seed('weekly',{ delivery_key:'weekly:user:2026-12-07' })
    expect(await resumeWeeklyEmail(db,'user')).toBe('sent')
    expect(requests[0].key).toBe('weekly:user:2026-12-07')
  })
  it('returns the original receipt on a repeated one-time email request',async () => {
    const { db,requests } = harness()
    const first = await deliverEmail(db,{ ...input,type:'first_week' })
    expect(await resumeEmail(db,'user','first_week')).toEqual({ status:'skipped',messageId:first.messageId })
    expect(requests).toHaveLength(1)
  })
  it('does not prepare messages while looking for pending receipts',async () => {
    const { db,state,provider } = harness()
    expect(await resumeWeeklyEmail(db,'user')).toBeNull()
    expect(await resumeEmail(db,'user','first_week')).toBeNull()
    expect(provider).not.toHaveBeenCalled()
    expect(state.deliveries.size).toBe(0)
  })
  it('does not resend known legacy nudges or reintroduce a runner with legacy training receipts',async () => {
    const { db,state,provider } = harness()
    state.history.push({ id:'nudge',user_id:'user',message_type:'nudge_connect_platform',platform:'system',status:'sent',sent_at:new Date().toISOString() })
    expect((await deliverEmail(db,{ ...input,type:'nudge_connect_platform' })).status).toBe('skipped')
    state.history.push({ id:'legacy',user_id:'user',message_type:null,platform:'garmin',status:'sent',sent_at:'2026-01-01T00:00:00Z' })
    expect(await resumeEmail(db,'user','first_week')).toEqual({ status:'skipped',messageId:null })
    expect(provider).not.toHaveBeenCalled()
  })
  it('fails closed on history lookup errors instead of sending without deduplication',async () => {
    const { db,state,provider } = harness();state.failHistory = true
    await expect(deliverEmail(db,{ ...input,type:'welcome' })).rejects.toThrow('Failed to check email history')
    expect(provider).not.toHaveBeenCalled()
  })
  it('recovers queued lifecycle mail independently of onboarding age or schedule',async () => {
    const { db,seed,state,requests } = harness()
    seed('nudge_connect_platform');seed('first_week')
    seed('welcome',{ first_attempt_at:new Date(Date.now() - 24 * 3600000).toISOString() })
    const result = await recoverPendingEmails(db)
    expect(result).toMatchObject({ sent:2,failed:1,deferred:0 })
    expect(requests).toHaveLength(2)
    expect(state.deliveries.get('welcome:user')?.status).toBe('pending')
    await expect(resumeEmail(db,'user','welcome')).rejects.toThrow('operator review required')
    expect(requests).toHaveLength(2)
  })
  it('does not recover training emails after the user opts out',async () => {
    const { db,seed,state,provider } = harness()
    seed('weekly');state.planOptIn = false
    expect(await recoverPendingEmails(db)).toMatchObject({ sent:0,skipped:1,failed:0 })
    expect(provider).not.toHaveBeenCalled()
  })
  it('holds a frozen message for review rather than sending to a changed recipient',async () => {
    const { db,seed,state,provider } = harness()
    seed('welcome');state.email = 'changed@example.com'
    await expect(resumeEmail(db,'user','welcome')).rejects.toThrow('recipient changed')
    expect(provider).not.toHaveBeenCalled()
  })
  it('honors explicit legacy nudge markers even if an old deployment wrote the receipt after migration',async () => {
    const { db,state,provider } = harness()
    state.history.push({ id:'legacy',user_id:'user',message_type:null,platform:'system',status:'sent',sent_at:new Date().toISOString(),error_message:'nudge_connect_platform' })
    expect((await deliverEmail(db,{ ...input,type:'nudge_connect_platform' })).status).toBe('skipped')
    expect(provider).not.toHaveBeenCalled()
  })
})
