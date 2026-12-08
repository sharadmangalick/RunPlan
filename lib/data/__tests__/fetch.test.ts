import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { ingestPlatformData } from '../fetch'
import { ingestActivities, ingestDailyMetrics } from '../ingestion'

vi.mock('../ingestion')

describe('write-through ingestion errors', () => {
  beforeEach(() => {
    const result = { inserted: 0, merged: 0, skipped: 0, errors: [] }
    vi.mocked(ingestActivities).mockResolvedValue(result)
    vi.mocked(ingestDailyMetrics).mockResolvedValue(result)
  })

  it.each(['activities', 'metrics'])('surfaces %s write errors instead of returning success', async kind => {
    vi.mocked(kind === 'activities' ? ingestActivities : ingestDailyMetrics).mockResolvedValue({
      inserted: 0, merged: 0, skipped: 0, errors: ['database rejected a reading'],
    })
    await expect(ingestPlatformData({
      supabase: createClient('https://example.supabase.co', 'test'), userId: 'user', provider: 'garmin',
      platformData: { activities: [], sleep: [], heartRate: [], dailySummaries: [] },
    })).rejects.toThrow('database rejected a reading')
  })
})
