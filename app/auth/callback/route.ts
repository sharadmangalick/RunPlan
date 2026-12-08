import { createAdminClient,createServerClient } from '@/lib/supabase-server'
import { after,NextRequest,NextResponse } from 'next/server'
import { sendWelcomeEmails } from '@/lib/emails/welcome'

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get('code')
  const recovering = requestUrl.searchParams.get('next') === '/reset-password'
  const failed = () => NextResponse.redirect(new URL(recovering ? '/forgot-password?error=invalid_link' : '/login?error=auth_callback',request.url))

  if (!code || requestUrl.searchParams.has('error')) return failed()

  if (code) {
    const supabase = await createServerClient()
    const { data,error } = await supabase.auth.exchangeCodeForSession(code)
    if (error || !data?.user) return failed()
    if (recovering) return NextResponse.redirect(new URL('/reset-password',request.url))

    // Send welcome email for new OAuth users (created within the last 60 seconds)
    if (data?.user) {
      const createdAt = new Date(data.user.created_at)
      const isNewUser = Date.now() - createdAt.getTime() < 60_000
      if (isNewUser) {
        const candidate = data.user.user_metadata?.name || data.user.user_metadata?.full_name
        const name = typeof candidate === 'string' ? candidate : 'Runner'
        const email = data.user.email
        if (email) {
          const userId = data.user.id
          after(async () => {
            try { await sendWelcomeEmails(createAdminClient(),{ id:userId,email,name }) }
            catch (error) { console.error('OAuth welcome delivery failed',error) }
          })
        }
      }
    }
  }

  return NextResponse.redirect(new URL('/dashboard', request.url))
}
