import type { SupabaseClient } from '@supabase/supabase-js'
import { getGarminSyncData } from '@/lib/platforms/garmin/sync'
import { syncStravaConnection } from '@/lib/platforms/strava/sync'
import { ingestPlatformData } from './fetch'
import { DEFAULT_TIME_ZONE, localDate } from '@/lib/dates'

export async function syncUserFitnessData(supabase: SupabaseClient, userId: string): Promise<void> {
  const { data:profile,error:profileError } = await supabase.from('user_profiles').select('timezone').eq('id',userId).single()
  if (profileError) throw new Error(`Failed to read sync time zone: ${profileError.message}`)
  const timeZone = profile.timezone || DEFAULT_TIME_ZONE
  const { data:connections,error } = await supabase.from('platform_connections').select('id,platform,tokens_encrypted,iv').eq('user_id',userId).eq('status','active')
  if (error) throw new Error(`Failed to load fitness connections: ${error.message}`)
  for (const connection of connections || []) {
    if (connection.platform !== 'garmin' && connection.platform !== 'strava') continue
    if (connection.platform === 'strava') {
      await syncStravaConnection(supabase,userId,connection,timeZone)
      continue
    }
    const data = await getGarminSyncData(supabase,userId,connection,timeZone)
    await ingestPlatformData({ supabase,userId,provider:connection.platform,platformData:data })
    if (data.coverage?.completeDates.length) {
      const { error:coverageError } = await supabase.from('fitness_sync_coverage').upsert(data.coverage.completeDates.map(date => ({ user_id:userId,provider:connection.platform,date })),{ onConflict:'user_id,provider,date' })
      if (coverageError) throw new Error(`Failed to commit complete sync coverage: ${coverageError.message}`)
    }
  }
  const since = new Date(Date.now() - 43 * 86400000)
  const pending = await Promise.all([
    supabase.from('apple_health_workouts').select('id',{ count:'exact',head:true }).eq('user_id',userId).eq('canonical_processed',false).gte('start_time',since.toISOString()),
    supabase.from('apple_health_daily_metrics').select('id',{ count:'exact',head:true }).eq('user_id',userId).eq('canonical_processed',false).gte('date',localDate(since,timeZone)),
  ])
  for (const result of pending) {
    if (result.error) throw new Error(`Failed to verify Apple ingestion state: ${result.error.message}`)
    if (result.count) throw new Error('Recent Apple Health uploads are awaiting canonical ingestion; retry after background processing')
  }
}
