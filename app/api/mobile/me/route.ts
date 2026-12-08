/**
 * GET /api/mobile/me
 *
 * Returns the current user's profile, onboarding status, and connected sources.
 * Requires Bearer token authentication.
 *
 * Response:
 * {
 *   "id": "string",
 *   "email": "string",
 *   "name": "string | null",
 *   "onboarding_complete": boolean,
 *   "connected_sources": ["garmin", "apple_health"]
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'

export async function GET(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const adminClient = createAdminClient()

    // Get profile
    const { data: profile, error: profileError } = await (adminClient as any)
      .from('user_profiles')
      .select('*')
      .eq('id', auth.userId)
      .single()

    if (profileError || !profile) {
      return NextResponse.json(
        { error: 'User profile not found' },
        { status: 404 }
      )
    }

    // Get connected platform sources
    const { data: connections } = await (adminClient as any)
      .from('platform_connections')
      .select('platform')
      .eq('user_id', auth.userId)
      .eq('status', 'active').eq('platform', 'garmin')

    const connectedSources = (connections || []).map((c: any) => c.platform)

    // Check if user has Apple Health data uploaded
    const { count: healthWorkouts } = await (adminClient as any)
      .from('apple_health_workouts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)

    if (healthWorkouts && healthWorkouts > 0) {
      connectedSources.push('apple_health')
    }

    return NextResponse.json({
      id: auth.userId,
      email: profile.email,
      name: profile.name || null,
      onboarding_complete: profile.onboarding_status === 'completed',
      connected_sources: Array.from(new Set(connectedSources)),
    })
  } catch (error) {
    console.error('Mobile /me error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
