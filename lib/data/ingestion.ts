import type { SupabaseClient } from '@supabase/supabase-js'
import type { ActivityCandidate, DailyMetricsCandidate, ProviderName } from './deduplication'
import { log } from '@/lib/logging'

export interface IngestionResult {
  inserted: number
  merged: number
  skipped: number
  errors: string[]
}

type SourceCandidate = ActivityCandidate | DailyMetricsCandidate

export function serializeFitnessCandidate(record: SourceCandidate) {
  const source_id = 'source_activity_id' in record ? record.source_activity_id : record.date
  const { provider: _provider, ...measurements } = record
  const data = 'start_time' in measurements ? { ...measurements,start_time:measurements.start_time.toISOString() } : measurements
  for (const value of Object.values(data)) {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite measurement')
    if (typeof value === 'number' && value < 0) throw new Error('Negative measurement')
  }
  if (!Object.values(data).some(value => typeof value === 'number')) throw new Error('No measured values')
  return { source_id,data }
}

async function ingestSources(
  supabase: SupabaseClient,
  userId: string,
  provider: ProviderName,
  kind: 'activity' | 'daily',
  records: SourceCandidate[],
  observedAt?: string,
): Promise<IngestionResult> {
  const result: IngestionResult = { inserted: 0, merged: 0, skipped: 0, errors: [] }
  for (const record of records) {
    const sourceId = 'source_activity_id' in record ? record.source_activity_id : record.date
    try {
      if (record.provider !== provider) throw new Error('Source provider does not match import provider')
      const { data } = serializeFitnessCandidate(record)
      // Matching, source upsert, field selection, and cache invalidation commit together.
      const { data: outcome, error } = await supabase.rpc('upsert_fitness_source', {
        p_user_id: userId,
        p_provider: provider,
        p_kind: kind,
        p_source_id: sourceId,
        p_data: data,
        ...(observedAt ? { p_observed_at: observedAt } : {}),
      }).abortSignal(AbortSignal.timeout(20000))
      if (error) throw new Error(error.message)
      if (!outcome || !['inserted', 'merged', 'skipped'].includes(outcome.action)) {
        throw new Error('Invalid ingestion transaction response')
      }
      result[outcome.action as 'inserted' | 'merged' | 'skipped']++
    } catch (error) {
      result.errors.push(`${kind} ${sourceId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  log(result.errors.length ? 'error' : 'info', `Ingestion complete for ${provider}`, {
    userId, kind, inserted: result.inserted, merged: result.merged, skipped: result.skipped, errors: result.errors.length,
  })
  return result
}

export function ingestActivities(supabase: SupabaseClient, userId: string, provider: ProviderName, activities: ActivityCandidate[], observedAt?: string): Promise<IngestionResult> {
  return ingestSources(supabase, userId, provider, 'activity', activities, observedAt)
}

export function ingestDailyMetrics(supabase: SupabaseClient, userId: string, provider: ProviderName, metrics: DailyMetricsCandidate[], observedAt?: string): Promise<IngestionResult> {
  return ingestSources(supabase, userId, provider, 'daily', metrics, observedAt)
}

export function assertIngestionSucceeded(result: IngestionResult): void {
  if (result.errors.length) throw new Error(`Canonical ingestion failed: ${result.errors.join('; ')}`)
}
