import { afterEach,describe,expect,it,vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ session:vi.fn(),health:vi.fn(),strava:vi.fn() }))
vi.mock('@/lib/supabase-server',() => ({ createServerClient:mocks.session,createAdminClient:() => ({}) }))
vi.mock('@/lib/data/source-health',() => ({ getSourceHealth:mocks.health }))
vi.mock('@/lib/data/sync-strava',() => ({ syncReportingStravaConnections:mocks.strava }))
import { GET as cron } from '@/app/api/cron/data-health/route'
import { GET as admin } from '@/app/api/admin/data-health/route'
import { GET as strava } from '@/app/api/cron/sync-strava/route'

afterEach(() => { vi.clearAllMocks();vi.unstubAllEnvs() })
describe('private source diagnostics',() => {
  it('requires an exact nonempty cron credential before reading any source details',async () => {
    vi.stubEnv('CRON_SECRET','')
    expect((await cron(new NextRequest('https://example.com/api/cron/data-health'))).status).toBe(401)
    vi.stubEnv('CRON_SECRET','secret')
    expect((await cron(new NextRequest('https://example.com/api/cron/data-health',{ headers:{ authorization:'Bearer wrong' } }))).status).toBe(401)
    expect(mocks.health).not.toHaveBeenCalled()
    expect((await strava(new NextRequest('https://example.com/api/cron/sync-strava'))).status).toBe(401)
    expect(mocks.strava).not.toHaveBeenCalled()
  })
  it('exposes only aggregate Strava outcomes and fails visibly when a connection cannot sync',async () => {
    vi.stubEnv('CRON_SECRET','secret')
    const counts = { synced:1,skipped:2,failed:1,deferred:0 }
    mocks.strava.mockResolvedValue(counts)
    const response = await strava(new NextRequest('https://example.com/api/cron/sync-strava?force=true',{ headers:{ authorization:'Bearer secret' } }))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual(counts)
    expect(mocks.strava).toHaveBeenCalledWith({},true)
  })
  it('returns only aggregate operational health to the scheduler and surfaces unhealthy status',async () => {
    vi.stubEnv('CRON_SECRET','secret')
    mocks.health.mockResolvedValue({ sources:[{ user_id:'private-user' }],summary:{ healthy:false,overdue_ingestion:1 } })
    const response = await cron(new NextRequest('https://example.com/api/cron/data-health',{ headers:{ authorization:'Bearer secret' } }))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ healthy:false,overdue_ingestion:1 })
  })
  it('does not expose administrator diagnostics to unsigned or nonadministrator users',async () => {
    mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:null } }) } })
    expect((await admin()).status).toBe(401)
    mocks.session.mockResolvedValue({ auth:{ getUser:async () => ({ data:{ user:{ email:'runner@example.com' } } }) } })
    expect((await admin()).status).toBe(403)
    expect(mocks.health).not.toHaveBeenCalled()
  })
})
