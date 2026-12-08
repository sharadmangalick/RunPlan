import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { trackScheduledRun } from '@/lib/data/scheduler'
import { reconcileFitnessData } from '@/lib/data/sync'

export const maxDuration = 300
export async function GET(request:NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  try {
    const db = createAdminClient()
    return await trackScheduledRun(request,db,'reconciliation',async () => {
      const result = await reconcileFitnessData(db)
      const complete = result.failed === 0 && result.partial === 0
      return NextResponse.json({ success:complete,...result },{ status:complete ? 200 : 503 })
    })
  } catch (error) {
    console.error('Bounded fitness reconciliation failed',error instanceof Error ? error.message : 'Unknown failure')
    return NextResponse.json({ error:'Fitness reconciliation failed' },{ status:500 })
  }
}
