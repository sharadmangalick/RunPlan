import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { syncReportingStravaConnections } from '@/lib/data/sync-strava'

export const maxDuration = 300

export async function GET(request:NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  }
  try {
    const results = await syncReportingStravaConnections(createAdminClient(),request.nextUrl.searchParams.get('force') === 'true')
    return NextResponse.json(results,{ status:results.failed ? 503 : 200 })
  } catch (failure) {
    console.error('Strava scheduler failed',failure)
    return NextResponse.json({ error:'Unable to synchronize Strava sources' },{ status:500 })
  }
}
