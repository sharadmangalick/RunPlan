/**
 * Mobile Auth Helper
 *
 * Authenticates mobile API requests using Bearer token (Supabase access_token).
 * Mobile clients obtain tokens via Sign in with Apple or email auth, then pass
 * them as `Authorization: Bearer <access_token>` on every request.
 *
 * This is separate from the web auth (cookie-based) to keep concerns clean.
 */

import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import type { Database } from '../database.types'

export interface MobileAuthResult {
  userId: string
  email: string
}

/**
 * Authenticate a mobile request using the Authorization: Bearer header.
 * Returns the user ID and email, or a NextResponse error.
 */
export async function authenticateMobileRequest(
  request: NextRequest
): Promise<MobileAuthResult | NextResponse> {
  const authHeader = request.headers.get('authorization')

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return NextResponse.json(
      { error: 'Missing or invalid Authorization header' },
      { status: 401 }
    )
  }

  const token = authHeader.slice(7) // Remove "Bearer "

  // Create a Supabase client authenticated with the user's access token
  const supabase = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        headers: { Authorization: `Bearer ${token}` }
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    }
  )

  const { data: { user }, error } = await supabase.auth.getUser(token)

  if (error || !user) {
    return NextResponse.json(
      { error: 'Invalid or expired token' },
      { status: 401 }
    )
  }

  return {
    userId: user.id,
    email: user.email || ''
  }
}

/**
 * Helper to check if an auth result is an error response.
 */
export function isAuthError(result: MobileAuthResult | NextResponse): result is NextResponse {
  return result instanceof NextResponse
}
