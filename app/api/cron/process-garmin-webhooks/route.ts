import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { processPendingFitnessUploads } from '@/lib/data/process-pending'
import { trackScheduledRun } from '@/lib/data/scheduler'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  }
  try {
    const db = createAdminClient()
    return await trackScheduledRun(request,db,'ingestion',async () => {
      const result = await processPendingFitnessUploads(db)
      return NextResponse.json({ success:result.failed === 0,...result },{ status:result.failed ? 503 : 200 })
    })
  } catch (error) {
    console.error('Fitness upload worker failed',error)
    return NextResponse.json({ error:'Fitness upload processing failed' },{ status:500 })
  }
}
