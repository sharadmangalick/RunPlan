/**
 * Unified Data Layer
 *
 * Central export point for the canonical data store, ingestion pipeline,
 * and deduplication logic. This is the scalable multi-provider data layer
 * that replaces direct provider.getAllData() calls.
 *
 * Architecture:
 *   Provider (Garmin/Strava/Apple Health)
 *     → normalizers.ts (convert to canonical format)
 *     → ingestion.ts (deduplicate + upsert)
 *     → canonical_activities / canonical_daily_metrics (DB)
 *     → canonical-store.ts (read as AllPlatformData for planner)
 */

// Deduplication engine
export {
  type ProviderName,
  type ActivityCandidate,
  type DailyMetricsCandidate,
  type DedupMatch,
  isLikelyDuplicate,
  mergeActivities,
  mergeDailyMetrics,
} from './deduplication'

// Ingestion pipeline
export {
  type IngestionResult,
  ingestActivities,
  ingestDailyMetrics,
  assertIngestionSucceeded,
} from './ingestion'

// Canonical store reader
export {
  getCanonicalData,
  hasCanonicalData,
} from './canonical-store'

// Unified fetch helper
export {
  ingestPlatformData,
  getUnifiedPlatformData,
} from './fetch'

// Normalizers (provider data → canonical candidates)
export {
  activityToCandidate,
  dailyDataToCandidates,
} from './normalizers'
