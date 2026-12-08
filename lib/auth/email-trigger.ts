import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'

const ADMIN_EMAIL = 'smangalick@gmail.com'

export async function authorizeEmailTrigger(request: NextRequest): Promise<{ userId:string | null } | NextResponse> {
  if (request.headers.get('x-manual-trigger') !== 'true') {
    const secret = process.env.CRON_SECRET
    return secret && request.headers.get('authorization') === `Bearer ${secret}`
      ? { userId:null }
      : NextResponse.json({ error:'Unauthorized' },{ status:401 })
  }
  const db = await createServerClient()
  const { data:{ user },error } = await db.auth.getUser()
  if (error || !user) return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  let body: unknown
  try { body = await request.json() }
  catch { return NextResponse.json({ error:'Invalid JSON request' },{ status:400 }) }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error:'Invalid email request' },{ status:400 })
  const input = body as { user_id?:unknown; send_all?:unknown }
  if ((input.user_id != null && (typeof input.user_id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.user_id)))
    || (input.send_all != null && typeof input.send_all !== 'boolean') || (input.user_id && input.send_all)) {
    return NextResponse.json({ error:'Invalid email target' },{ status:400 })
  }
  const target = typeof input.user_id === 'string' ? input.user_id : user.id
  if ((input.send_all || target !== user.id) && user.email !== ADMIN_EMAIL) {
    return NextResponse.json({ error:'Administrator access required' },{ status:403 })
  }
  return { userId:input.send_all ? '__all__' : target }
}
