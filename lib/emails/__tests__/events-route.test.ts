import { afterEach,describe,expect,it,vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/webhooks/resend/route'
import { InvalidEmailWebhook } from '../events'
const record = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase-server',() => ({ createAdminClient:() => ({}) }))
vi.mock('../events',async importOriginal => ({ ...await importOriginal<typeof import('../events')>(),recordEmailWebhook:record }))
afterEach(() => { vi.clearAllMocks() })
describe('provider webhook HTTP boundary',() => {
  it('requires a signature and bounds bodies even without content-length',async () => {
    expect((await POST(new NextRequest('https://example.test',{ method:'POST',body:'{}' }))).status).toBe(401)
    expect((await POST(new NextRequest('https://example.test',{ method:'POST',headers:{ 'svix-signature':'test' },body:'x'.repeat(65537) }))).status).toBe(413)
    expect(record).not.toHaveBeenCalled()
  })
  it('passes the exact raw body and acknowledges only after durable persistence',async () => {
    record.mockResolvedValueOnce(undefined)
    const raw = '{ "event": "unchanged whitespace" }'
    expect((await POST(new NextRequest('https://example.test',{ method:'POST',headers:{ 'svix-signature':'test' },body:raw }))).status).toBe(204)
    expect(record.mock.calls[0][1]).toBe(raw)
    record.mockRejectedValueOnce(Error('database unavailable'))
    expect((await POST(new NextRequest('https://example.test',{ method:'POST',headers:{ 'svix-signature':'test' },body:raw }))).status).toBe(503)
    record.mockRejectedValueOnce(new InvalidEmailWebhook('bad signature'))
    expect((await POST(new NextRequest('https://example.test',{ method:'POST',headers:{ 'svix-signature':'test' },body:raw }))).status).toBe(400)
  })
})
