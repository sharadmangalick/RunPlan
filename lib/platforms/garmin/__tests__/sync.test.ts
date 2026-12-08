import { afterEach,describe,expect,it,vi } from 'vitest'
import { getGarminDataset,verifyGarminSyncIdentity } from '../sync'
import type { GarminOAuthTokens } from '../../interface'

const tokens:GarminOAuthTokens = { access_token:'access',refresh_token:'refresh',expires_at:2208988800,user_id:'routing-id',token_type:'Bearer' }
const window = { start:1796630400,end:1796716800 }
afterEach(() => vi.unstubAllGlobals())
describe('isolated Garmin datasets',() => {
  it('requires an exact Wellness identity response before accepting mismatched OAuth metadata',async () => {
    const fetch = vi.fn(async (_url:RequestInfo | URL) => new Response('{"userId":"routing-id"}'))
    vi.stubGlobal('fetch',fetch)
    await verifyGarminSyncIdentity({ ...tokens,user_id:'oauth-subject' },'routing-id',new AbortController().signal)
    expect(String(fetch.mock.calls[0][0])).toContain('/user/id')
    await expect(verifyGarminSyncIdentity(tokens,'another-wellness-user',new AbortController().signal)).rejects.toThrow('do not match verified sync routing')
  })
  it('keeps non-running workouts and requests only the selected dataset and explicit window',async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ activityId:123,activityType:'CYCLING',startTimeInSeconds:1796630400,durationInSeconds:3600,distanceInMeters:20000 }])))
    vi.stubGlobal('fetch',fetch)
    const data = await getGarminDataset(tokens,'activities',window,new AbortController().signal)
    expect(data.activities).toHaveLength(1)
    expect(data.activities[0].type).toBe('bike')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0][0])).toContain('/activities?uploadStartTimeInSeconds=1796630400&uploadEndTimeInSeconds=1796716800')
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer access')
  })
  it('does not discard a successful sibling dataset after another one fails',async () => {
    vi.stubGlobal('fetch',vi.fn(async (url:string) => url.includes('/activities?') ? new Response('forbidden',{ status:403 }) : new Response('[]')))
    const outcomes = await Promise.allSettled(['activities','sleep','daily'].map(dataset => getGarminDataset(tokens,dataset as 'activities' | 'sleep' | 'daily',window,new AbortController().signal)))
    expect(outcomes.map(outcome => outcome.status)).toEqual(['rejected','fulfilled','fulfilled'])
  })
  it('rejects invalid windows before any request, and forwards cancellation',async () => {
    const fetch = vi.fn(async (_url:string,options:RequestInit) => { options.signal?.throwIfAborted();return new Response('[]') })
    vi.stubGlobal('fetch',fetch)
    await expect(getGarminDataset(tokens,'sleep',{ start:1,end:86402 },new AbortController().signal)).rejects.toThrow('Invalid Garmin upload-time window')
    expect(fetch).not.toHaveBeenCalled()
    const controller = new AbortController();controller.abort()
    await expect(getGarminDataset(tokens,'daily',window,controller.signal)).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
