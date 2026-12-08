import { NextResponse } from 'next/server'
import { STRAVA_RETIREMENT_MESSAGE } from '@/lib/platforms/retirement'

export function GET() {
  return NextResponse.json({ error:STRAVA_RETIREMENT_MESSAGE,code:'provider_retired',help:'/integrations/strava' },{ status:410 })
}
