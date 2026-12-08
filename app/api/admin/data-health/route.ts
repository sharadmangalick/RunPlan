import { NextResponse } from 'next/server'
import { createAdminClient, createServerClient } from '@/lib/supabase-server'
import { getSourceHealth } from '@/lib/data/source-health'

export async function GET() {
  const session = await createServerClient()
  const { data:{ user },error } = await session.auth.getUser()
  if (error || !user) return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  if (user.email !== 'smangalick@gmail.com') return NextResponse.json({ error:'Administrator access required' },{ status:403 })
  try { return NextResponse.json(await getSourceHealth(createAdminClient())) }
  catch (failure) {
    console.error('Admin source health check failed',failure)
    return NextResponse.json({ error:'Unable to verify fitness source health' },{ status:500 })
  }
}
