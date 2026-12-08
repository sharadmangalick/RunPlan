import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { decryptTokens } from '@/lib/encryption'
import { acquireLease,releaseLease } from '@/lib/data/leases'

export const maxDuration = 300

export async function POST(request:NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  const db = createAdminClient()
  const owner = await acquireLease(db,'retirement:strava',240000)
  if (!owner) return NextResponse.json({ error:'Retirement already running' },{ status:409 })
  try {
    const { data:connections,error } = await db.from('platform_connections').select('id,tokens_encrypted,iv')
      .eq('platform','strava').eq('status','deregistered').limit(10).abortSignal(AbortSignal.timeout(10000))
    if (error) throw new Error(`Failed to load retired credentials: ${error.message}`)
    const result = { revoked:0,credentials_deleted:0,deletion_failed:0,revocation_unconfirmed:{} as Record<string,number> }
    for (const connection of connections || []) {
      let reason:string | null = null
      try {
        const tokens = decryptTokens<{ access_token:string }>(connection.tokens_encrypted,connection.iv)
        if (typeof tokens.access_token !== 'string' || !tokens.access_token) throw new Error('Invalid retired credentials')
        const response = await fetch('https://www.strava.com/oauth/deauthorize',{
          method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),
          headers:{ authorization:`Bearer ${tokens.access_token}` },
        })
        if (response.ok) result.revoked++
        else reason = `http_${response.status}`
        await response.body?.cancel()
      } catch {
        reason = 'request_or_credentials_failed'
      }
      if (reason) {
        result.revocation_unconfirmed[reason] = (result.revocation_unconfirmed[reason] || 0) + 1
        console.warn('Strava deauthorization could not be confirmed; purging local credentials',{ reason })
      }
      const { data:removed,error:removeError } = await db.from('platform_connections').delete().eq('id',connection.id)
        .eq('platform','strava').eq('status','deregistered').select('id').abortSignal(AbortSignal.timeout(10000))
      if (removeError) { result.deletion_failed++;console.error('Retired credential deletion failed',{ code:removeError.code }) }
      else result.credentials_deleted += removed?.length || 0
    }
    return NextResponse.json(result,{ status:result.deletion_failed ? 503 : Object.keys(result.revocation_unconfirmed).length ? 207 : 200 })
  } finally {
    await releaseLease(db,'retirement:strava',owner)
  }
}
