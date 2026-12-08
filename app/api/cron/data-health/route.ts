import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { getSourceHealth } from '@/lib/data/source-health'

export async function GET(request:NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  }
  try {
    const { summary } = await getSourceHealth(createAdminClient())
    return NextResponse.json(summary,{ status:summary.healthy ? 200 : 503 })
  } catch (error) {
    console.error('Source health check failed',error)
    return NextResponse.json({ error:'Unable to verify fitness source health' },{ status:500 })
  }
}
