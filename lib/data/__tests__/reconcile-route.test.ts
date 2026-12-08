import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ admin:vi.fn(),work:vi.fn(),track:vi.fn() }))
vi.mock('@/lib/supabase-server',() => ({ createAdminClient:mocks.admin }))
vi.mock('@/lib/data/sync',() => ({ reconcileFitnessData:mocks.work }))
vi.mock('@/lib/data/scheduler',() => ({ trackScheduledRun:mocks.track }))
import { GET } from '@/app/api/cron/reconcile-fitness/route'
beforeEach(() => { vi.clearAllMocks();vi.stubEnv('CRON_SECRET','secret');mocks.admin.mockReturnValue({});mocks.track.mockImplementation((_request,_db,_component,work) => work()) })
afterEach(() => vi.unstubAllEnvs())
describe('bounded reconciliation route',() => {
  it('rejects unauthorized calls before reading or mutating sync state',async () => {
    expect((await GET(new NextRequest('https://example.test/api/cron/reconcile-fitness'))).status).toBe(401)
    expect(mocks.admin).not.toHaveBeenCalled();expect(mocks.work).not.toHaveBeenCalled()
  })
  it.each([{ checked:2,partial:0,failed:0,deferred:0 },{ checked:0,partial:1,failed:0,deferred:1 },{ checked:0,partial:0,failed:1,deferred:0 }])('reports incomplete pulls explicitly: %j',async result => {
    mocks.work.mockResolvedValue(result)
    const response = await GET(new NextRequest('https://example.test/api/cron/reconcile-fitness',{ headers:{ authorization:'Bearer secret' } }))
    expect(response.status).toBe(result.partial || result.failed ? 503 : 200)
    expect(await response.json()).toMatchObject({ ...result,success:!(result.partial || result.failed) })
    expect(mocks.track).toHaveBeenCalledWith(expect.anything(),{},'reconciliation',expect.any(Function))
  })
})
