/**
 * GET /api/mobile/onboarding/state
 *
 * Returns the user's current onboarding status so the iOS app can resume
 * from the correct step if onboarding was interrupted.
 *
 * Response:
 * {
 *   "status": "not_started | goals_set | health_connected | completed",
 *   "has_goals": boolean,
 *   "has_health_data": boolean,
 *   "onboarding_complete": boolean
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

    // Check profile/onboarding status
    const { data: profile } = await (adminClient as any)
      .from('user_profiles')
      .select('onboarding_status')
      .eq('id', auth.userId)
      .single()

    // Check if training config exists (goals set)
    const { data: config } = await (adminClient as any)
      .from('training_configs')
      .select('id')
      .eq('user_id', auth.userId)
      .single()

    // Check if any Apple Health workouts exist
    const { count: healthCount } = await (adminClient as any)
      .from('apple_health_workouts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)

    const hasGoals = !!config
    const hasHealthData = (healthCount || 0) > 0
    const onboardingComplete = profile?.onboarding_status === 'completed'

    let status: string
    if (onboardingComplete) {
      status = 'completed'
    } else if (hasHealthData) {
      status = 'health_connected'
    } else if (hasGoals) {
      status = 'goals_set'
    } else {
      status = 'not_started'
    }

    return NextResponse.json({
      status,
      has_goals: hasGoals,
      has_health_data: hasHealthData,
      onboarding_complete: onboardingComplete,
    })
  } catch (error) {
    console.error('Mobile onboarding/state error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
