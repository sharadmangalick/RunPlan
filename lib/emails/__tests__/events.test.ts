import { createHmac } from 'node:crypto'
import { describe,it,expect,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { verifyWebhookSignature,recordEmailWebhook } from '../events'

const secret = `whsec_${Buffer.from('local test signing key').toString('base64')}`
const body = () => JSON.stringify({ type:'email.bounced',created_at:new Date().toISOString(),data:{ email_id:'receipt',from:'RunPlan <noreply@runplan.fun>',to:['runner@example.com'] } })
function headers(payload:string,timestamp = String(Math.floor(Date.now()/1000))) {
  return new Headers({ 'svix-id':'msg_test','svix-timestamp':timestamp,'svix-signature':`v1,${createHmac('sha256',Buffer.from(secret.slice(6),'base64')).update(`msg_test.${timestamp}.${payload}`).digest('base64')}` })
}
describe('signed minimal provider events',() => {
  it('matches the published Svix reference vector',() => {
    expect(verifyWebhookSignature('{"event_type":"ping","data":{"success":true}}',new Headers({ 'svix-id':'msg_loFOjxBNrRLzqYUf','svix-timestamp':'1731705121','svix-signature':'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=' }), 'whsec_plJ3nmyCDGBKInavdOK15jsl',1731705121000)).toBe('msg_loFOjxBNrRLzqYUf')
  })
  it('rejects tampering and stale or future timestamps; accepts a valid rotation signature',() => {
    const b = body(),h = headers(b)
    expect(() => verifyWebhookSignature(b+' ',h,secret)).toThrow('signature')
    expect(() => verifyWebhookSignature(b,h,'whsec_A===')).toThrow('configured webhook signing secret')
    expect(() => verifyWebhookSignature(b,headers(b,String(Math.floor(Date.now()/1000)-301)),secret)).toThrow('timestamp')
    expect(() => verifyWebhookSignature(b,headers(b,String(Math.floor(Date.now()/1000)+301)),secret)).toThrow('timestamp')
    h.set('svix-signature',`v2,ignored ${h.get('svix-signature')}`)
    expect(verifyWebhookSignature(b,h,secret)).toBe('msg_test')
  })
  it('persists only verified metadata, not content, and surfaces failed storage for provider retries',async () => {
    let fail = false
    const requests:Array<{ path:string; input:unknown }> = []
    const fetch = vi.fn(async (url:RequestInfo | URL,options?:RequestInit) => {
      const path = new URL(String(url)).pathname;requests.push({ path,input:JSON.parse(String(options?.body || '{}')) })
      return new Response(JSON.stringify(path.endsWith('fitness_webhook_signing_secret') ? secret : fail ? { message:'storage unavailable' } : null),{ status:fail && path.endsWith('record_fitness_email_event') ? 500 : 200,headers:{ 'content-type':'application/json' } })
    })
    const db = createClient('https://example.supabase.co','test',{ global:{ fetch } }),b = body()
    await recordEmailWebhook(db,b,headers(b))
    expect(requests[1].input).toEqual({ p_event_id:'msg_test',p_provider_id:'receipt',p_recipient:'runner@example.com',p_type:'email.bounced',p_occurred_at:JSON.parse(b).created_at })
    await expect(recordEmailWebhook(db,b+' ',headers(b))).rejects.toThrow('signature')
    expect(requests.filter(r => r.path.endsWith('record_fitness_email_event'))).toHaveLength(1)
    fail = true
    await expect(recordEmailWebhook(db,b,headers(b))).rejects.toThrow('persist email event')
  })
})
