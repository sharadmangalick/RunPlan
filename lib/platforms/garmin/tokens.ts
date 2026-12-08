import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminOAuthTokens } from '../interface'
import { GarminAdapter } from './adapter'
import { freshConnectionTokens } from '../refresh'

export function freshGarminTokens(db:SupabaseClient, userId:string, connectionId:string): Promise<GarminOAuthTokens> {
  const adapter = new GarminAdapter()
  return freshConnectionTokens<GarminOAuthTokens>(db,userId,connectionId,'garmin',value => adapter.isTokenValid(value),async current => {
    const refreshed = await adapter.refreshTokens(current)
    if (!refreshed.success || !refreshed.tokens || !('user_id' in refreshed.tokens)) throw new Error(refreshed.error || 'Failed to refresh Garmin tokens')
    return { ...refreshed.tokens,user_id:refreshed.tokens.user_id || current.user_id }
  })
}
