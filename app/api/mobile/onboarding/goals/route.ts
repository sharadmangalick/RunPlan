/**
 * POST /api/mobile/onboarding/goals
 *
 * Submits training goals from the mobile onboarding flow.
 * Creates or updates the user's training_configs entry.
 *
 * Request body:
 * {
 *   "training_goal": "build_habit | improve_fitness | five_k | ten_k | half_marathon | marathon | maintain | return_after_break",
 *   "run_days_per_week": 3,
 *   "cross_training": ["bike", "strength"],
 *   "primary_priority": "get_faster | build_mileage | avoid_injury | have_more_energy | lose_weight_safely | stay_consistent",
 *   "preferred_long_run_day": "saturday",
 *   "unavailable_days": ["wednesday"]
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'

// Map mobile goal names to existing training_configs schema
function mapGoalToConfig(goals: any) {
  const goalMapping: Record<string, { goal_category: string; goal_type: string }> = {
    'build_habit': { goal_category: 'non_race', goal_type: 'build_base' },
    'improve_fitness': { goal_category: 'non_race', goal_type: 'get_faster' },
    'five_k': { goal_category: 'race', goal_type: '5k' },
    'ten_k': { goal_category: 'race', goal_type: '10k' },
    'half_marathon': { goal_category: 'race', goal_type: 'half_marathon' },
    'marathon': { goal_category: 'race', goal_type: 'marathon' },
    'maintain': { goal_category: 'non_race', goal_type: 'maintain_fitness' },
    'return_after_break': { goal_category: 'non_race', goal_type: 'return_from_injury' },
  }

  const mapped = goalMapping[goals.training_goal] || { goal_category: 'non_race', goal_type: 'build_base' }

  // Map priority to intensity preference
  const intensityMapping: Record<string, string> = {
    'get_faster': 'aggressive',
    'build_mileage': 'normal',
    'avoid_injury': 'conservative',
    'have_more_energy': 'conservative',
    'lose_weight_safely': 'conservative',
    'stay_consistent': 'normal',
  }

  const longRunDayMapping: Record<string, string> = {
    'saturday': 'saturday',
    'sunday': 'sunday',
    // Default all others to saturday
  }

  return {
    goal_category: mapped.goal_category as 'race' | 'non_race',
    goal_type: mapped.goal_type,
    runs_per_week: goals.run_days_per_week || 3,
    intensity_preference: (intensityMapping[goals.primary_priority] || 'normal') as 'conservative' | 'normal' | 'aggressive',
    preferred_long_run_day: (longRunDayMapping[goals.preferred_long_run_day] || 'saturday') as 'saturday' | 'sunday',
    // Start with conservative base mileage for new users
    current_weekly_mileage: 10,
    experience_level: 'beginner' as const,
  }
}

export async function POST(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth

  try {
    const goals = await request.json()
    const adminClient = createAdminClient()

    const configData = mapGoalToConfig(goals)

    // Upsert training config
    const { error } = await (adminClient as any)
      .from('training_configs')
      .upsert({
        user_id: auth.userId,
        ...configData,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' })

    if (error) {
      console.error('Error saving goals:', error)
      return NextResponse.json(
        { error: 'Failed to save goals' },
        { status: 500 }
      )
    }

    // Update onboarding status
    await (adminClient as any)
      .from('user_profiles')
      .update({
        onboarding_status: 'goals_set',
        updated_at: new Date().toISOString(),
      })
      .eq('id', auth.userId)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Mobile onboarding/goals error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
