import { NextRequest, NextResponse } from 'next/server'
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get('code')

  if (code) {
    const supabase = createRouteHandlerClient({ cookies })
    const { data } = await supabase.auth.exchangeCodeForSession(code)

    // Send welcome email for new OAuth users (created within the last 60 seconds)
    if (data?.user) {
      const createdAt = new Date(data.user.created_at)
      const isNewUser = Date.now() - createdAt.getTime() < 60_000
      if (isNewUser) {
        const name = data.user.user_metadata?.name || data.user.user_metadata?.full_name || 'Runner'
        const email = data.user.email
        if (email) {
          fetch(new URL('/api/send-welcome-email', request.url), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, name }),
          }).catch(() => {})
        }
      }
    }
  }

  return NextResponse.redirect(new URL('/dashboard', request.url))
}
