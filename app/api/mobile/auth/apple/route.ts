/**
 * POST /api/mobile/auth/apple
 *
 * Exchanges an Apple Sign In identity token for a Supabase session.
 * Returns access_token + refresh_token + user profile for mobile clients.
 *
 * Request body:
 * {
 *   "identity_token": "string (Apple's identityToken from ASAuthorization)",
 *   "full_name": "string | null (only provided on first sign-in)"
 * }
 *
 * Response:
 * {
 *   "access_token": "string",
 *   "refresh_token": "string",
 *   "expires_in": 3600,
 *   "user": { id, email, name, onboarding_complete, connected_sources }
 * }
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase-server'
import type { Database } from '@/lib/database.types'

export async function POST(request: NextRequest) {
  try {
    const { identity_token, full_name } = await request.json()

    if (!identity_token) {
      return NextResponse.json(
        { error: 'identity_token is required' },
        { status: 400 }
      )
    }

    // Use Supabase's built-in Apple provider to exchange the identity token
    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    const { data: authData, error: authError } = await supabase.auth.signInWithIdToken({
      provider: 'apple',
      token: identity_token,
    })

    if (authError || !authData.session || !authData.user) {
      console.error('Apple auth error:', authError)
      return NextResponse.json(
        { error: authError?.message || 'Authentication failed' },
        { status: 401 }
      )
    }

    const { session, user } = authData
    const adminClient = createAdminClient()

    // Ensure user_profile exists (upsert on first sign-in)
    const { data: existingProfile } = await (adminClient as any)
      .from('user_profiles')
      .select('*')
      .eq('id', user.id)
      .single()

    if (!existingProfile) {
      // First time sign-in — create profile
      const displayName = full_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'Runner'
      await (adminClient as any)
        .from('user_profiles')
        .insert({
          id: user.id,
          email: user.email,
          name: displayName,
          onboarding_status: 'not_started',
          preferred_platform: 'garmin', // Will be updated when they connect Apple Health
          distance_unit: 'mi',
        })
    }

    // Get current profile for response
    const { data: profile } = await (adminClient as any)
      .from('user_profiles')
      .select('*')
      .eq('id', user.id)
      .single()

    // Get connected sources
    const { data: connections } = await (adminClient as any)
      .from('platform_connections')
      .select('platform')
      .eq('user_id', user.id)
      .eq('status', 'active')

    const connectedSources = (connections || []).map((c: any) => c.platform)
    // Add apple_health if they have workouts uploaded
    // (Apple Health isn't an OAuth connection — it's client-push)

    return NextResponse.json({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: session.expires_in,
      user: {
        id: user.id,
        email: user.email,
        name: profile?.name || null,
        onboarding_complete: profile?.onboarding_status === 'completed',
        connected_sources: connectedSources,
      }
    })
  } catch (error) {
    console.error('Mobile Apple auth error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  }
}
