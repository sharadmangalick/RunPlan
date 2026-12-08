import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { GarminAdapter } from '../adapter'
import { getGarminSyncData } from '../sync'
import { getWebhookHealthData } from '../webhook-data'
import { freshGarminTokens } from '../tokens'
import type { GarminOAuthTokens } from '../../interface'

vi.mock('../tokens')
vi.mock('../webhook-data', async importOriginal => ({
  ...await importOriginal<typeof import('../webhook-data')>(),
  getWebhookHealthData: vi.fn(),
}))

const empty = { activities: [], sleep: [], dailySummaries: [], heartRate: [], vo2max: [] }
const connection = { id: 'connection', tokens_encrypted: 'encrypted', iv: 'iv' }
const tokens: GarminOAuthTokens = {
  access_token: 'access', refresh_token: 'refresh', expires_at: 1796774400,
  user_id: 'routing-id', token_type: 'Bearer',
}

describe('Garmin weekly sync', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-07T16:00:00Z'))
    vi.mocked(freshGarminTokens).mockResolvedValue(tokens)
    vi.mocked(getWebhookHealthData).mockResolvedValue(empty)
    vi.spyOn(GarminAdapter.prototype, 'isTokenValid').mockReturnValue(true)
    vi.spyOn(GarminAdapter.prototype, 'getAllData').mockResolvedValue(empty)
  })

  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('uses recent pushed data when OAuth is unavailable', async () => {
    vi.mocked(freshGarminTokens).mockRejectedValue(new Error('OAuth unavailable'))
    vi.mocked(getWebhookHealthData).mockResolvedValue({
      ...empty, dailySummaries: [{ date: '2026-12-07', steps: 8000 }],
    })
    const db = createClient('https://example.supabase.co', 'test')
    const data = await getGarminSyncData(db, 'user', connection)
    expect(data.dailySummaries[0].steps).toBe(8000)
    expect(GarminAdapter.prototype.getAllData).not.toHaveBeenCalled()
  })

  it('does not silently use stale pushed data after a pull failure', async () => {
    vi.mocked(GarminAdapter.prototype.getAllData).mockRejectedValue(new Error('Garmin unavailable'))
    vi.mocked(getWebhookHealthData).mockResolvedValue({
      ...empty, dailySummaries: [{ date: '2026-11-30', steps: 8000 }],
    })
    const db = createClient('https://example.supabase.co', 'test')
    await expect(getGarminSyncData(db, 'user', connection)).rejects.toThrow('Garmin unavailable')
  })

  it('pulls only with the fresh credentials returned by the distributed refresh service', async () => {
    vi.mocked(freshGarminTokens).mockResolvedValue({ ...tokens,access_token:'new-access' })
    const db = createClient('https://example.supabase.co', 'test')
    await getGarminSyncData(db, 'user', connection)
    expect(freshGarminTokens).toHaveBeenCalledWith(db,'user',connection.id)
    expect(GarminAdapter.prototype.getAllData).toHaveBeenCalledWith(expect.objectContaining({ access_token: 'new-access' }), 7)
  })

  it('does not pull with an unpersisted rotated refresh token', async () => {
    vi.mocked(freshGarminTokens).mockRejectedValue(new Error('Failed to persist refreshed credentials'))
    const db = createClient('https://example.supabase.co', 'test')
    await expect(getGarminSyncData(db, 'user', connection)).rejects.toThrow('Failed to persist')
    expect(GarminAdapter.prototype.getAllData).not.toHaveBeenCalled()
  })
})
