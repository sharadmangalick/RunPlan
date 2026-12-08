import { afterEach,describe,expect,it,vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { NextRequest,NextResponse } from 'next/server'
import { trackScheduledRun,checkSchedulerWatchdog } from '../scheduler'
const deliver = vi.hoisted(() => vi.fn(async () => ({ status:'sent',messageId:'receipt' })))
vi.mock('@/lib/emails/delivery',() => ({ deliverEmail:deliver }))

function harness(overdue = false) {
  const updates:unknown[] = [],starts:unknown[] = []
  const components = ['github','supabase'].flatMap(source => ['ingestion','weekly_email','email_recovery','reconciliation'].map(component => ({ source,component,last_started_at:null,last_succeeded_at:null,overdue:source === 'github' && overdue })))
  let incidentOpen = false
  const fetch = vi.fn(async (url:RequestInfo | URL,options?:RequestInit) => {
    const path = new URL(String(url)).pathname,body = JSON.parse(String(options?.body || '{}'))
    let response:unknown = null
    if (path.endsWith('fitness_scheduler_runs')) {
      if (options?.method === 'POST') { starts.push(body);response = { id:'run' } } else updates.push(body)
    } else if (path.endsWith('fitness_scheduler_health_v2')) response = { enabled:true,enabled_at:new Date().toISOString(),components }
    else if (path.endsWith('fitness_scheduler_incident')) { incidentOpen = body.p_unhealthy;response = incidentOpen ? '00000000-0000-0000-0000-000000000001' : null }
    else if (path.endsWith('user_profiles')) response = { id:'admin',email:'admin@example.test' }
    else throw new Error(`Unexpected request: ${path}`)
    return new Response(JSON.stringify(response),{ headers:{ 'content-type':'application/json' } })
  })
  return { db:createClient('https://example.supabase.co','test',{ global:{ fetch } }),updates,starts,fetch,get incidentOpen() { return incidentOpen } }
}
afterEach(() => { vi.unstubAllEnvs();vi.clearAllMocks() })
describe('persisted scheduler supervision',() => {
  it('records completion only after work succeeds, and distinguishes manual invocation from the independent clocks',async () => {
    vi.stubEnv('CRON_SECRET','test');const { db,updates,starts } = harness()
    const request = new NextRequest('https://example.test',{ headers:{ authorization:'Bearer test','x-fitness-scheduler':'supabase' } })
    await trackScheduledRun(request,db,'ingestion',async () => { expect(updates).toHaveLength(0);return NextResponse.json({ processed:1 }) })
    expect(starts).toEqual([{ component:'ingestion',source:'supabase' }])
    expect(updates).toEqual([expect.objectContaining({ status:'succeeded' })])
    await trackScheduledRun(new NextRequest('https://example.test',{ headers:{ authorization:'Bearer test' } }),db,'weekly_email',async () => NextResponse.json({ error:'partial failure' },{ status:503 }))
    expect(starts[1]).toEqual({ component:'weekly_email',source:'manual' })
    expect(updates[1]).toMatchObject({ status:'failed' })
  })
  it('does not execute unauthorized work, and records an exception as failure rather than a healthy heartbeat',async () => {
    vi.stubEnv('CRON_SECRET','test');const { db,updates,fetch } = harness(),work = vi.fn()
    expect((await trackScheduledRun(new NextRequest('https://example.test'),db,'ingestion',work)).status).toBe(401)
    expect(fetch).not.toHaveBeenCalled();expect(work).not.toHaveBeenCalled()
    await expect(trackScheduledRun(new NextRequest('https://example.test',{ headers:{ authorization:'Bearer test' } }),db,'ingestion',async () => { throw Error('worker failed') })).rejects.toThrow('worker failed')
    expect(updates).toEqual([expect.objectContaining({ status:'failed' })])
  })
  it('uses the durable incident ID for an independent alert, and stops alerting after recovery',async () => {
    const unhealthy = harness(true)
    expect(await checkSchedulerWatchdog(unhealthy.db)).toMatchObject({ overdue_components:4,incident_open:true })
    expect(deliver).toHaveBeenCalledWith(unhealthy.db,expect.objectContaining({ type:'scheduler_alert',incidentId:'00000000-0000-0000-0000-000000000001' }))
    deliver.mockClear()
    expect(await checkSchedulerWatchdog(harness().db)).toMatchObject({ overdue_components:0,incident_open:false })
    expect(deliver).not.toHaveBeenCalled()
  })
})
