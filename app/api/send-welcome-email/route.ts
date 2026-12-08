import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { sendWelcomeEmails } from '@/lib/emails/welcome'

export async function POST(request:NextRequest) {
  let input:unknown
  try { input = await request.json() }
  catch { return NextResponse.json({ error:'Invalid JSON request' },{ status:400 }) }
  if (!input || typeof input !== 'object' || !('email' in input) || typeof input.email !== 'string'
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email) || input.email.length > 254)
    return NextResponse.json({ error:'A valid registration email is required' },{ status:400 })
  try {
    const db = createAdminClient()
    // Signup can precede email confirmation; only a recent, persisted registration is eligible.
    const { data:profile,error } = await db.from('user_profiles').select('id,email,name')
      .eq('email',input.email.trim().toLowerCase()).gte('created_at',new Date(Date.now() - 24 * 3600000).toISOString()).maybeSingle()
    if (error) throw new Error(`Failed to verify welcome eligibility: ${error.message}`)
    if (!profile) return NextResponse.json({ error:'No eligible new registration' },{ status:404 })
    const { data:registration,error:registrationError } = await db.auth.admin.getUserById(profile.id)
    if (registrationError) throw new Error(`Failed to verify registration identity: ${registrationError.message}`)
    const registered = registration.user
    if (!registered.email || registered.email.toLowerCase() !== profile.email.toLowerCase()
      || Date.now() - Date.parse(registered.created_at) > 24 * 3600000)
      return NextResponse.json({ error:'No eligible new registration' },{ status:404 })
    const result = await sendWelcomeEmails(db,{ id:profile.id,email:registered.email,name:profile.name })
    if (result.status === 'suppressed') return NextResponse.json({ success:false,suppressed:true,error:'Email address is suppressed after a delivery failure or spam complaint; no message sent' },{ status:409 })
    return NextResponse.json({ success:true,skipped:result.status === 'skipped',messageId:result.messageId })
  } catch (error) {
    console.error('Welcome email delivery failed',error)
    return NextResponse.json({ error:'Failed to deliver welcome messages; retry shortly' },{ status:503 })
  }
}
