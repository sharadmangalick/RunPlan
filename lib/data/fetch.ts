/**
 * Platform Data Fetcher
 *
 * Unified helper that fetches data from a provider, ingests it into the
 * canonical store, and returns AllPlatformData for the planner.
 *
 * Supports two modes:
 * 1. Write-through: fetch from provider → ingest → return data
 * 2. Canonical-first: read from canonical store (for users already backfilled)
 *
 * This is the single entry point that all routes should use instead of
 * calling adapter.getAllData() directly.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AllPlatformData, PlatformTokens } from '@/lib/platforms/interface'
import type { ProviderName } from './deduplication'
import { getCanonicalData, hasCanonicalData } from './canonical-store'
import { ingestActivities, ingestDailyMetrics } from './ingestion'
import { activityToCandidate, dailyDataToCandidates } from './normalizers'
import { log } from '@/lib/logging'

interface FetchAndIngestOptions {
  supabase: SupabaseClient
  userId: string
  provider: ProviderName
  /** The platform data already fetched from the provider (pass-through) */
  platformData: AllPlatformData
  /** Whether to ingest into canonical store (default: true) */
  ingest?: boolean
}

/**
 * Ingest already-fetched platform data into the canonical store.
 * Call this after adapter.getAllData() to populate canonical tables.
 *
 * Returns the same platformData passed in (no transformation).
 */
export async function ingestPlatformData({
  supabase,
  userId,
  provider,
  platformData,
  ingest = true,
}: FetchAndIngestOptions): Promise<AllPlatformData> {
  if (!ingest) return platformData

  try {
    // Convert activities to candidates and ingest
    const activityCandidates = platformData.activities.map(a =>
      activityToCandidate(a, provider)
    )

    const dailyCandidates = dailyDataToCandidates(
      provider,
      platformData.sleep,
      platformData.heartRate,
      platformData.dailySummaries,
      platformData.vo2max
    )

    // Run ingestion in parallel
    const [actResult, metricResult] = await Promise.all([
      ingestActivities(supabase, userId, provider, activityCandidates),
      ingestDailyMetrics(supabase, userId, provider, dailyCandidates),
    ])

    const errors = [...actResult.errors, ...metricResult.errors]
    if (errors.length > 0) {
      throw new Error(`Failed to ingest ${provider} data: ${errors.join('; ')}`)
    }

    log('info', `Platform data ingested for ${provider}`, {
      userId,
      activities: { inserted: actResult.inserted, merged: actResult.merged, skipped: actResult.skipped },
      metrics: { inserted: metricResult.inserted, merged: metricResult.merged },
    })
  } catch (err) {
    log('error', `Ingestion failed for ${provider}`, { userId, error: String(err) })
    throw err
  }

  return platformData
}

/**
 * Get platform data for a user, preferring canonical store if available.
 * Falls back to the provided platformData if canonical store is empty.
 *
 * Use this for the gradual migration: once canonical data is populated,
 * reads come from the deduplicated store; otherwise falls back to raw provider data.
 */
export async function getUnifiedPlatformData(
  supabase: SupabaseClient,
  userId: string,
  days: number,
  fallbackData?: AllPlatformData
): Promise<AllPlatformData> {
  // Check if user has canonical data
  const hasCanonical = await hasCanonicalData(supabase, userId)

  if (hasCanonical) {
    const canonicalData = await getCanonicalData(supabase, userId, days)
    // Only use canonical if it has meaningful data
    if (canonicalData.activities.length > 0 || canonicalData.dailySummaries.length > 0) {
      log('info', 'Using canonical data store', { userId, activities: canonicalData.activities.length })
      return canonicalData
    }
  }

  // Fall back to direct provider data
  if (fallbackData) {
    return fallbackData
  }

  // No data available
  return { activities: [], sleep: [], heartRate: [], dailySummaries: [] }
}
