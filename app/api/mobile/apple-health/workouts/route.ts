/**
 * POST /api/mobile/apple-health/workouts
 *
 * Accepts normalized Apple Health workout data from the iOS app.
 * Stores workouts for use in plan generation and insights.
 *
 * Request body:
 * {
 *   "source": "apple_health",
 *   "workouts": [
 *     {
 *       "source_activity_id": "uuid",
 *       "sport_type": "running | walking | cycling | strength | other",
 *       "start_time": "2026-05-20T06:30:00-07:00",
 *       "duration_seconds": 2700,
 *       "distance_meters": 7200,
 *       "avg_hr": 138,
 *       "max_hr": 164,
 *       "active_energy_kcal": 520
 *     }
 *   ]
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { ingestActivities } from '@/lib/data'
import type { ActivityCandidate } from '@/lib/data'

export async function POST(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const { source, workouts } = await request.json()

    if (!workouts || !Array.isArray(workouts) || workouts.length === 0) {
      return NextResponse.json(
        { error: 'workouts array is required and must not be empty' },
        { status: 400 }
      )
    }

    const adminClient = createAdminClient()

    // Upsert workouts (deduplicate by source_activity_id)
    const rows = workouts.map((w: any) => ({
      user_id: auth.userId,
      source: source || 'apple_health',
      source_activity_id: w.source_activity_id,
      sport_type: w.sport_type || 'other',
      start_time: w.start_time,
      duration_seconds: w.duration_seconds,
      distance_meters: w.distance_meters || null,
      elevation_gain_meters: w.elevation_gain_meters || null,
      avg_hr: w.avg_hr || null,
      max_hr: w.max_hr || null,
      avg_pace_seconds_per_km: w.avg_pace_seconds_per_km || null,
      active_energy_kcal: w.active_energy_kcal || null,
      workout_title: w.workout_title || null,
      synced_at: new Date().toISOString(),
    }))

    // Use upsert to handle duplicates (same user + source_activity_id)
    const { error } = await (adminClient as any)
      .from('apple_health_workouts')
      .upsert(rows, {
        onConflict: 'user_id,source_activity_id',
        ignoreDuplicates: false,
      })

    if (error) {
      console.error('Error storing workouts:', error)
      return NextResponse.json(
        { error: 'Failed to store workouts' },
        { status: 500 }
      )
    }

    // Update the platform connection status for Apple Health
    // (We treat Apple Health as a virtual "connection" tracked via profile metadata)
    await (adminClient as any)
      .from('user_profiles')
      .update({
        updated_at: new Date().toISOString(),
      })
      .eq('id', auth.userId)

    // Ingest into canonical store for unified deduplication
    const sportTypeMap: Record<string, string> = {
      running: 'run', walking: 'walk', cycling: 'bike',
      swimming: 'swim', hiking: 'hike', strength: 'strength',
    }
    const candidates: ActivityCandidate[] = workouts.map((w: any) => ({
      provider: 'apple_health' as const,
      source_activity_id: w.source_activity_id,
      activity_type: sportTypeMap[w.sport_type] || 'other',
      start_time: new Date(w.start_time),
      duration_seconds: w.duration_seconds,
      distance_meters: w.distance_meters || null,
      avg_hr: w.avg_hr || null,
      max_hr: w.max_hr || null,
      elevation_gain_meters: w.elevation_gain_meters || null,
      avg_pace_seconds_per_km: w.avg_pace_seconds_per_km || null,
      active_calories: w.active_energy_kcal || null,
      total_calories: null,
      avg_cadence: null,
      perceived_exertion: null,
      aerobic_training_effect: null,
      anaerobic_training_effect: null,
      device_name: null,
      name: w.workout_title || null,
    }))
    await ingestActivities(adminClient, auth.userId, 'apple_health', candidates).catch(() => {})

    return NextResponse.json({
      success: true,
      workouts_stored: rows.length,
    })
  } catch (error) {
    console.error('Mobile apple-health/workouts error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
