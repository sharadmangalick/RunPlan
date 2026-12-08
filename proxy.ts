import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { normalizeSessionCookies } from '@/lib/auth/session-cookies'

const ADMIN_EMAIL = 'smangalick@gmail.com'

export async function proxy(request:NextRequest) {
  let response = NextResponse.next({ request })
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    cookies:{
      getAll:() => normalizeSessionCookies(request.cookies.getAll()),
      setAll:values => {
        values.forEach(({ name,value }) => request.cookies.set(name,value))
        response = NextResponse.next({ request })
        values.forEach(({ name,value,options }) => response.cookies.set(name,value,options))
      },
    },
  })
  const { data:{ user } } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname
  let destination:string | null = null
  if (!user && (pathname.startsWith('/dashboard') || pathname.startsWith('/admin'))) destination = '/login'
  else if (user && pathname.startsWith('/admin') && user.email !== ADMIN_EMAIL) destination = '/dashboard'
  else if (user && ['/login','/signup'].includes(pathname)) destination = '/dashboard'
  if (destination) {
    const redirect = NextResponse.redirect(new URL(destination,request.url))
    response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie))
    return redirect
  }
  return response
}

export const config = { matcher:['/dashboard/:path*','/admin/:path*','/login','/signup','/reset-password'] }
