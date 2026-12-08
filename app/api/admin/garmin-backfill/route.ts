import { NextRequest, NextResponse } from 'next/server'
import { freshGarminTokens } from '@/lib/platforms/garmin/tokens'
import { createAdminClient, createServerClient } from '@/lib/supabase-server';
import { log } from '@/lib/logging'
export const maxDuration = 300

const GARMIN_API_BASE = 'https://apis.garmin.com/wellness-api/rest'

// Backfill data types that satisfy the Endpoint Coverage Test
const BACKFILL_TYPES = [
  'dailies',
  'epochs',
  'sleeps',
  'stressDetails',
  'activities',
  'hrv',
  'healthSnapshot',
]

export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Get user's Garmin connection
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: connection } = await (supabase as any)
      .from('platform_connections')
      .select('id, tokens_encrypted, iv')
      .eq('user_id', user.id)
      .eq('platform', 'garmin')
      .eq('status', 'active')
      .single()

    if (!connection) {
      return NextResponse.json({ error: 'No active Garmin connection found' }, { status: 404 })
    }

    const tokens = await freshGarminTokens(createAdminClient(),user.id,connection.id)

    // Last 7 days in Unix seconds
    const now = Math.floor(Date.now() / 1000)
    const sevenDaysAgo = now - 7 * 24 * 60 * 60

    const results: Record<string, { status: number; ok: boolean; body?: string }> = {}

    for (const type of BACKFILL_TYPES) {
      try {
        const url = `${GARMIN_API_BASE}/backfill/${type}?summaryStartTimeInSeconds=${sevenDaysAgo}&summaryEndTimeInSeconds=${now}`
        const response = await fetch(url, {
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Bearer ${tokens.access_token}`,
          },
        })

        const body = await response.text()
        results[type] = { status: response.status, ok: response.ok, body }
        log('info', `Garmin backfill: ${type}`, { status: response.status, ok: response.ok, userId: user.id })
      } catch (err) {
        log('error', `Garmin backfill failed: ${type}`, { error: String(err) })
        results[type] = { status: 0, ok: false, body: String(err) }
      }
    }

    return NextResponse.json({ success: true, results })
  } catch (error) {
    log('error', 'Garmin backfill error', { error: String(error) })
    return NextResponse.json({ error: 'Backfill failed', details: String(error) }, { status: 500 })
  }
}
