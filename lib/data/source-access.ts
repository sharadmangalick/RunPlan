import type { SupabaseClient } from '@supabase/supabase-js'
import { STRAVA_RETIREMENT_MESSAGE } from '@/lib/platforms/retirement'

export class MissingFitnessSourceError extends Error {}

export async function assertCurrentFitnessSource(db:SupabaseClient,userId:string,profile:{ strava_retired_at?:string | null }) {
  if (!profile.strava_retired_at) return
  const [garmin,apple] = await Promise.all([
    db.from('platform_connections').select('id',{ head:true,count:'exact' }).eq('user_id',userId).eq('platform','garmin').eq('status','active').abortSignal(AbortSignal.timeout(10000)),
    db.from('fitness_source_records').select('id',{ head:true,count:'exact' }).eq('user_id',userId).eq('provider','apple_health').abortSignal(AbortSignal.timeout(10000)),
  ])
  for (const result of [garmin,apple]) if (result.error) throw new Error(`Failed to verify supported data source: ${result.error.message}`)
  if (!garmin.count && !apple.count) throw new MissingFitnessSourceError(STRAVA_RETIREMENT_MESSAGE)
}
