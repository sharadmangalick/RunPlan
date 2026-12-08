import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { checkSchedulerWatchdog,trackScheduledRun } from '@/lib/data/scheduler'

export const maxDuration = 120
export async function GET(request:NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  try {
    const db = createAdminClient()
    return await trackScheduledRun(request,db,'watchdog',async () => NextResponse.json(await checkSchedulerWatchdog(db)))
  } catch (error) {
    console.error('Scheduler watchdog failed',error instanceof Error ? error.message : 'Unknown failure')
    return NextResponse.json({ error:'Scheduler watchdog failed' },{ status:503 })
  }
}
