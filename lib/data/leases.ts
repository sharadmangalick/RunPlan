import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

export async function acquireLease(db: SupabaseClient, key: string, waitMilliseconds = 0): Promise<string | null> {
  const owner = randomUUID()
  const deadline = Date.now() + waitMilliseconds
  do {
    const { data,error } = await db.rpc('acquire_fitness_lease', { p_key:key,p_owner:owner,p_seconds:90 }).abortSignal(AbortSignal.timeout(10000))
    if (error) throw new Error(`Failed to acquire operation lease: ${error.message}`)
    if (typeof data !== 'boolean') throw new Error('Invalid operation lease response')
    if (data === true) return owner
    if (Date.now() >= deadline) return null
    await new Promise(resolve => setTimeout(resolve,250 + Math.random() * 250))
  } while (Date.now() < deadline)
  return null
}

export async function releaseLease(db: SupabaseClient, key: string, owner: string): Promise<void> {
  const { error } = await db.rpc('release_fitness_lease', { p_key:key,p_owner:owner }).abortSignal(AbortSignal.timeout(10000))
  if (error) throw new Error(`Failed to release operation lease: ${error.message}`)
}
