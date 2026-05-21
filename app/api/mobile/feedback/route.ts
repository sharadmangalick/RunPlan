/**
 * POST /api/mobile/feedback
 *
 * Accepts post-workout feedback from the mobile app.
 * Stores RPE, felt assessment, and completion status for plan adaptation.
 *
 * Request body:
 * {
 *   "workout_id": "string (date or activity ID)",
 *   "rpe": 5,
 *   "felt": "easy | moderate | hard | terrible",
 *   "notes": "string | null",
 *   "completed": true
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'

export async function POST(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const { workout_id, rpe, felt, notes, completed } = await request.json()

    if (!workout_id) {
      return NextResponse.json(
        { error: 'workout_id is required' },
        { status: 400 }
      )
    }

    if (rpe !== undefined && (rpe < 1 || rpe > 10)) {
      return NextResponse.json(
        { error: 'rpe must be between 1 and 10' },
        { status: 400 }
      )
    }

    const adminClient = createAdminClient()

    const { error } = await (adminClient as any)
      .from('workout_feedback')
      .upsert({
        user_id: auth.userId,
        workout_id,
        rpe: rpe || null,
        felt: felt || null,
        notes: notes || null,
        completed: completed ?? true,
        created_at: new Date().toISOString(),
      }, { onConflict: 'user_id,workout_id' })

    if (error) {
      console.error('Error saving feedback:', error)
      return NextResponse.json(
        { error: 'Failed to save feedback' },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Mobile /feedback error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
