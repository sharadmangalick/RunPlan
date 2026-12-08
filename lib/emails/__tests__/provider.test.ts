import { afterEach,describe,expect,it,vi } from 'vitest'
import { sendEmail,verifyEmailReceipt } from '../provider'

const payload = { from:'sender@example.com',to:'runner@example.com',subject:'Signup',text:'Plain-text admin notification' }
afterEach(() => { vi.unstubAllGlobals();vi.unstubAllEnvs() })
describe('shared email provider transport',() => {
  it('verifies an existing exact receipt with GET only, without sending a message',async () => {
    vi.stubEnv('RESEND_API_KEY','test-key')
    const created = new Date(Date.now() - 24 * 3600000).toISOString()
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id:'receipt',...payload,to:[payload.to],created_at:created })))
    vi.stubGlobal('fetch',fetch)
    await expect(verifyEmailReceipt('receipt',payload,created)).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith('https://api.resend.com/emails/receipt',expect.objectContaining({ method:'GET' }))
  })
  it.each([{ to:['other@example.com'] },{ subject:'Other message' },{ text:'Changed content' },{ from:'other@example.com' },{ created_at:'2000-01-01T00:00:00Z' },{ created_at:new Date().toISOString() }])('refuses mismatched receipt data: %j',async changes => {
    vi.stubEnv('RESEND_API_KEY','test-key')
    const created = new Date(Date.now() - 48 * 3600000).toISOString()
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({ id:'receipt',...payload,to:[payload.to],created_at:created,...changes }))))
    await expect(verifyEmailReceipt('receipt',payload,created)).rejects.toThrow('does not match')
  })
  it('supports text messages with the exact idempotency key and requires a real receipt',async () => {
    vi.stubEnv('RESEND_API_KEY','test-key')
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id:'receipt' })))
    vi.stubGlobal('fetch',fetch)
    expect(await sendEmail(payload,'signup_notification:user')).toBe('receipt')
    const [url,options] = fetch.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    expect(JSON.parse(options.body)).toEqual(payload)
    expect(new Headers(options.headers).get('idempotency-key')).toBe('signup_notification:user')
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })
  it('does not automatically retry rejected POSTs or expose the provider response body',async () => {
    vi.stubEnv('RESEND_API_KEY','test-key')
    const fetch = vi.fn().mockResolvedValue(new Response('private provider details',{ status:429 }))
    vi.stubGlobal('fetch',fetch)
    await expect(sendEmail(payload,'key')).rejects.toThrow('Email provider rejected delivery (429)')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each([{},null,{ id:'' },{ id:42 }])('rejects a successful response without a usable receipt: %j',async response => {
    vi.stubEnv('RESEND_API_KEY','test-key')
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(response))))
    await expect(sendEmail(payload,'key')).rejects.toThrow('no delivery receipt')
  })
  it('does not contact the provider when configuration is missing',async () => {
    vi.stubEnv('RESEND_API_KEY','')
    const fetch = vi.fn();vi.stubGlobal('fetch',fetch)
    await expect(sendEmail(payload,'key')).rejects.toThrow('not configured')
    expect(fetch).not.toHaveBeenCalled()
  })
})
