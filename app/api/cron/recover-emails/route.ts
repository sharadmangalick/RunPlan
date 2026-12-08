import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { recoverPendingEmails } from '@/lib/emails/delivery'
import { trackScheduledRun } from '@/lib/data/scheduler'

export const maxDuration = 300

export async function GET(request:NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  try {
    const db = createAdminClient()
    return await trackScheduledRun(request,db,'email_recovery',async () => {
      const results = await recoverPendingEmails(db)
      return NextResponse.json({ results },{ status:results.failed ? 503 : 200 })
    })
  } catch (error) {
    console.error('Email recovery failed',error)
    return NextResponse.json({ error:'Failed to recover pending email deliveries' },{ status:503 })
  }
}
