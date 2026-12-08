import { describe, expect, it, vi } from 'vitest'
import { GarminAdapter } from '../adapter'

const api = vi.hoisted(() => ({ activities:vi.fn(),sleep:vi.fn(),dailies:vi.fn() }))
vi.mock('../oauth-client', () => ({
  GarminOAuthClient: class {
    getActivities = api.activities
    getSleepData = api.sleep
    getDailySummaries = api.dailies
  },
  refreshAccessToken: vi.fn(),
}))

describe('Garmin pull normalization', () => {
  it('retains reported resting HR from daily pulls in both dataset and combined reads',async () => {
    api.activities.mockResolvedValue([]);api.sleep.mockResolvedValue([])
    api.dailies.mockResolvedValue([{ date:'2026-12-07',data:{ restingHeartRateInBeatsPerMinute:52,steps:8000 } }])
    const tokens = { access_token:'test',refresh_token:'test',user_id:'test',token_type:'Bearer',expires_at:Math.floor(Date.now()/1000)+3600 }
    const adapter = new GarminAdapter()
    const isolated = await adapter.getDataset(tokens,'daily',{ start:1796598000,end:1796684400 },AbortSignal.timeout(1000))
    const combined = await adapter.getAllData(tokens,7)
    for (const data of [isolated,combined]) expect(data.heartRate).toEqual([{ date:'2026-12-07',resting_hr:52,resting_hr_estimated:false,max_hr:undefined }])
  })
  it('distinguishes missing steps from zero, preserves zero activity, and combines basal and active calories', async () => {
    api.activities.mockResolvedValue([])
    api.sleep.mockResolvedValue([])
    api.dailies.mockResolvedValue([
      { date:'2026-12-06',data:{ bmrKilocalories:1000,activeKilocalories:200,activeTimeInSeconds:0,vigorousIntensityDurationInSeconds:0 } },
      { date:'2026-12-07',data:{ steps:0,bmrKilocalories:1000,activeKilocalories:0 } },
      { date:'2026-12-05',data:{ bmrKilocalories:1000 } },
    ])
    const data = await new GarminAdapter().getAllData({ access_token:'test',refresh_token:'test',user_id:'test',token_type:'Bearer',expires_at:Math.floor(Date.now() / 1000) + 3600 },7)
    expect(data.dailySummaries[0]).toMatchObject({ steps:undefined,total_calories:1200,active_minutes:0,vigorous_minutes:0 })
    expect(data.dailySummaries[1]).toMatchObject({ steps:0,total_calories:1000,active_calories:0 })
    expect(data.dailySummaries[2].total_calories).toBeUndefined()
  })
})
