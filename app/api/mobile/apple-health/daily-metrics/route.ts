/**
 * POST /api/mobile/apple-health/daily-metrics
 *
 * Uploads daily health metrics from Apple Health (resting HR, HRV, sleep, steps, etc.)
 * These supplement workout data and are used for recovery analysis.
 *
 * Request body:
 * {
 *   "metrics": [
 *     {
 *       "date": "2026-05-20",
 *       "source": "apple_health",
 *       "resting_hr": 52,
 *       "hrv": 45,
 *       "sleep_duration_seconds": 27000,
 *       "steps": 8500,
 *       "active_energy_kcal": 650
 *     }
 *   ]
 * }
 *
 * Response:
 * { "success": true, "days_synced": 7 }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { ingestDailyMetrics } from '@/lib/data'
import type { DailyMetricsCandidate } from '@/lib/data'

interface DailyMetric {
  date: string
  source: string
  resting_hr?: number | null
  hrv?: number | null
  sleep_duration_seconds?: number | null
  steps?: number | null
  active_energy_kcal?: number | null
}

export async function POST(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const { metrics } = await request.json()

    if (!metrics || !Array.isArray(metrics) || metrics.length === 0) {
      return NextResponse.json(
        { error: 'metrics array is required and must not be empty' },
        { status: 400 }
      )
    }

    if (metrics.length > 90) {
      return NextResponse.json(
        { error: 'Maximum 90 days of metrics per request' },
        { status: 400 }
      )
    }

    const adminClient = createAdminClient()

    const rows = metrics.map((m: DailyMetric) => ({
      user_id: auth.userId,
      date: m.date,
      source: m.source || 'apple_health',
      resting_hr: m.resting_hr ?? null,
      hrv: m.hrv ?? null,
      sleep_duration_seconds: m.sleep_duration_seconds ?? null,
      steps: m.steps ?? null,
      active_energy_kcal: m.active_energy_kcal ?? null,
    }))

    const { error } = await (adminClient as any)
      .from('apple_health_daily_metrics')
      .upsert(rows, { onConflict: 'user_id,date' })

    if (error) {
      console.error('Daily metrics upsert error:', error)
      return NextResponse.json(
        { error: 'Failed to save daily metrics' },
        { status: 500 }
      )
    }

    // Ingest into canonical store for unified deduplication
    const candidates: DailyMetricsCandidate[] = metrics.map((m: DailyMetric) => ({
      provider: 'apple_health' as const,
      date: m.date,
      steps: m.steps ?? null,
      total_distance_meters: null,
      active_minutes: null,
      vigorous_minutes: null,
      sedentary_minutes: null,
      active_calories: m.active_energy_kcal ?? null,
      total_calories: null,
      resting_hr: m.resting_hr ?? null,
      avg_hr: null,
      max_hr: null,
      hrv: m.hrv ?? null,
      total_sleep_seconds: m.sleep_duration_seconds ?? null,
      deep_sleep_seconds: null,
      light_sleep_seconds: null,
      rem_sleep_seconds: null,
      awake_seconds: null,
      sleep_score: null,
      stress_level: null,
      body_battery_high: null,
      body_battery_low: null,
      body_battery_charged: null,
      body_battery_drained: null,
      vo2max: null,
      fitness_level: null,
    }))
    await ingestDailyMetrics(adminClient, auth.userId, 'apple_health', candidates).catch(() => {})

    return NextResponse.json({
      success: true,
      days_synced: rows.length,
    })
  } catch (error) {
    console.error('Mobile daily-metrics error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
