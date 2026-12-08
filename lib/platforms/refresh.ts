import type { SupabaseClient } from '@supabase/supabase-js'
import type { PlatformTokens } from './interface'
import { decryptTokens, encryptTokens } from '@/lib/encryption'
import { acquireLease, releaseLease } from '@/lib/data/leases'

export async function freshConnectionTokens<T extends PlatformTokens>(
  db: SupabaseClient, userId: string, connectionId: string, provider: 'garmin' | 'strava',
  isValid: (tokens:T) => boolean, refresh: (tokens:T) => Promise<T>,
): Promise<T> {
  const key = `oauth:${connectionId}`
  const owner = await acquireLease(db,key,25000)
  if (!owner) throw new Error('Another sync is refreshing this connection; retry shortly')
  try {
    const { data:connection,error } = await db.from('platform_connections').select('tokens_encrypted,iv,status,platform')
      .eq('id',connectionId).eq('user_id',userId).abortSignal(AbortSignal.timeout(10000)).single()
    if (error) throw new Error(`Failed to read current OAuth credentials: ${error.message}`)
    if (connection.status !== 'active' || connection.platform !== provider) throw new Error('OAuth connection is not active')
    const current = decryptTokens<T>(connection.tokens_encrypted,connection.iv)
    if (isValid(current)) return current
    const rotated = await refresh(current)
    if (typeof rotated.access_token !== 'string' || !rotated.access_token || typeof rotated.refresh_token !== 'string' || !rotated.refresh_token
      || !Number.isFinite(rotated.expires_at) || !isValid(rotated)) throw new Error('Provider returned invalid or expired OAuth credentials')
    const encrypted = encryptTokens(rotated)
    const { error:saveError } = await db.rpc('save_refreshed_fitness_tokens', {
      p_connection_id:connectionId,p_user_id:userId,p_owner:owner,p_previous:connection.tokens_encrypted,
      p_tokens_encrypted:encrypted.tokens_encrypted,p_iv:encrypted.iv,
      p_expires_at:new Date(rotated.expires_at * 1000).toISOString(),
    }).abortSignal(AbortSignal.timeout(10000))
    if (saveError) throw new Error(`Failed to persist refreshed ${provider} credentials: ${saveError.message}`)
    return rotated
  } finally {
    await releaseLease(db,key,owner)
  }
}
