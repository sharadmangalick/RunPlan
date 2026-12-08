/**
 * Unified Ingestion Pipeline
 *
 * All providers feed data through this single pipeline:
 *   Provider Data → Normalize → Deduplicate → Upsert to Canonical Store
 *
 * Usage:
 *   await ingestActivities(supabase, userId, 'garmin', garminActivities)
 *   await ingestDailyMetrics(supabase, userId, 'apple_health', metrics)
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  type ProviderName,
  type ActivityCandidate,
  type DailyMetricsCandidate,
  isLikelyDuplicate,
  mergeActivities,
  mergeDailyMetrics,
} from './deduplication'
import { log } from '@/lib/logging'

export interface IngestionResult {
  inserted: number
  merged: number
  skipped: number
  errors: string[]
}

/**
 * Ingest activities from a provider into the canonical store.
 * Handles deduplication against existing records.
 */
export async function ingestActivities(
  supabase: SupabaseClient,
  userId: string,
  provider: ProviderName,
  activities: ActivityCandidate[]
): Promise<IngestionResult> {
  const result: IngestionResult = { inserted: 0, merged: 0, skipped: 0, errors: [] }

  if (activities.length === 0) return result

  // Find the time range of incoming activities for efficient DB lookup
  const startTimes = activities.map(a => a.start_time.getTime())
  const earliestTime = new Date(Math.min(...startTimes) - 10 * 60 * 1000)  // -10 min buffer
  const latestTime = new Date(Math.max(...startTimes) + 10 * 60 * 1000)   // +10 min buffer

  // Fetch existing canonical activities in this time window
  const { data: existing, error: fetchError } = await supabase
    .from('canonical_activities')
    .select('id, activity_type, start_time, duration_seconds, distance_meters, sources, primary_provider')
    .eq('user_id', userId)
    .gte('start_time', earliestTime.toISOString())
    .lte('start_time', latestTime.toISOString())

  if (fetchError) {
    result.errors.push(`Failed to fetch existing activities: ${fetchError.message}`)
    return result
  }

  const existingActivities = existing || []

  for (const incoming of activities) {
    try {
      // Check if this activity already exists from this same provider (exact source_activity_id)
      const alreadyIngested = existingActivities.find(e => {
        const sources = (e.sources as Array<{ provider: string; source_activity_id: string }>) || []
        return sources.some(
          s => s.provider === provider && s.source_activity_id === incoming.source_activity_id
        )
      })

      if (alreadyIngested) {
        result.skipped++
        continue
      }

      // Check for duplicate from a different provider
      let matchedExisting: typeof existingActivities[0] | null = null
      for (const e of existingActivities) {
        const existingCandidate: ActivityCandidate = {
          provider: e.primary_provider as ProviderName,
          source_activity_id: '',
          activity_type: e.activity_type,
          start_time: new Date(e.start_time),
          duration_seconds: e.duration_seconds,
          distance_meters: e.distance_meters,
          avg_hr: null, max_hr: null, elevation_gain_meters: null,
          avg_pace_seconds_per_km: null, active_calories: null, total_calories: null,
          avg_cadence: null, perceived_exertion: null, aerobic_training_effect: null,
          anaerobic_training_effect: null, device_name: null, name: null,
        }

        const { match } = isLikelyDuplicate(existingCandidate, incoming)
        if (match) {
          matchedExisting = e
          break
        }
      }

      if (matchedExisting) {
        // Merge: update existing record with richer data from incoming
        const existingSources = (matchedExisting.sources as Array<{ provider: string; source_activity_id: string; synced_at: string }>) || []
        const updatedSources = [
          ...existingSources,
          { provider, source_activity_id: incoming.source_activity_id, synced_at: new Date().toISOString() },
        ]

        // Full merge requires fetching the complete existing record
        const { data: fullExisting } = await supabase
          .from('canonical_activities')
          .select('*')
          .eq('id', matchedExisting.id)
          .single()

        if (fullExisting) {
          const existingCandidate: ActivityCandidate = {
            provider: fullExisting.primary_provider as ProviderName,
            source_activity_id: existingSources[0]?.source_activity_id || '',
            activity_type: fullExisting.activity_type,
            start_time: new Date(fullExisting.start_time),
            duration_seconds: fullExisting.duration_seconds,
            distance_meters: fullExisting.distance_meters,
            avg_hr: fullExisting.avg_hr,
            max_hr: fullExisting.max_hr,
            elevation_gain_meters: fullExisting.elevation_gain_meters,
            avg_pace_seconds_per_km: fullExisting.avg_pace_seconds_per_km,
            active_calories: fullExisting.active_calories,
            total_calories: fullExisting.total_calories,
            avg_cadence: fullExisting.avg_cadence,
            perceived_exertion: fullExisting.perceived_exertion,
            aerobic_training_effect: fullExisting.aerobic_training_effect,
            anaerobic_training_effect: fullExisting.anaerobic_training_effect,
            device_name: fullExisting.device_name,
            name: fullExisting.name,
          }

          const { merged, primary_provider } = mergeActivities(existingCandidate, incoming)

          const { error: updateError } = await supabase
            .from('canonical_activities')
            .update({
              duration_seconds: merged.duration_seconds,
              distance_meters: merged.distance_meters,
              avg_hr: merged.avg_hr,
              max_hr: merged.max_hr,
              elevation_gain_meters: merged.elevation_gain_meters,
              avg_pace_seconds_per_km: merged.avg_pace_seconds_per_km,
              active_calories: merged.active_calories,
              total_calories: merged.total_calories,
              avg_cadence: merged.avg_cadence,
              perceived_exertion: merged.perceived_exertion,
              aerobic_training_effect: merged.aerobic_training_effect,
              anaerobic_training_effect: merged.anaerobic_training_effect,
              device_name: merged.device_name,
              name: merged.name,
              sources: updatedSources,
              primary_provider,
              updated_at: new Date().toISOString(),
            })
            .eq('id', matchedExisting.id)

          if (updateError) {
            result.errors.push(`Merge failed for ${incoming.source_activity_id}: ${updateError.message}`)
          } else {
            result.merged++
          }
        }
      } else {
        // Insert new canonical activity
        const sources = [{ provider, source_activity_id: incoming.source_activity_id, synced_at: new Date().toISOString() }]

        const { error: insertError } = await supabase
          .from('canonical_activities')
          .insert({
            user_id: userId,
            activity_type: incoming.activity_type,
            start_time: incoming.start_time.toISOString(),
            end_time: incoming.start_time
              ? new Date(incoming.start_time.getTime() + incoming.duration_seconds * 1000).toISOString()
              : null,
            duration_seconds: incoming.duration_seconds,
            distance_meters: incoming.distance_meters,
            elevation_gain_meters: incoming.elevation_gain_meters,
            avg_hr: incoming.avg_hr,
            max_hr: incoming.max_hr,
            avg_pace_seconds_per_km: incoming.avg_pace_seconds_per_km,
            active_calories: incoming.active_calories,
            total_calories: incoming.total_calories,
            avg_cadence: incoming.avg_cadence,
            perceived_exertion: incoming.perceived_exertion,
            aerobic_training_effect: incoming.aerobic_training_effect,
            anaerobic_training_effect: incoming.anaerobic_training_effect,
            device_name: incoming.device_name,
            name: incoming.name,
            sources,
            primary_provider: provider,
          })

        if (insertError) {
          result.errors.push(`Insert failed for ${incoming.source_activity_id}: ${insertError.message}`)
        } else {
          result.inserted++
        }
      }
    } catch (err) {
      result.errors.push(`Unexpected error for ${incoming.source_activity_id}: ${err}`)
    }
  }

  log('info', `Ingestion complete for ${provider}`, {
    userId,
    inserted: result.inserted,
    merged: result.merged,
    skipped: result.skipped,
    errors: result.errors.length,
  })

  return result
}

/**
 * Ingest daily metrics from a provider into the canonical store.
 * Merges with existing data for the same dates.
 */
export async function ingestDailyMetrics(
  supabase: SupabaseClient,
  userId: string,
  provider: ProviderName,
  metrics: DailyMetricsCandidate[]
): Promise<IngestionResult> {
  const result: IngestionResult = { inserted: 0, merged: 0, skipped: 0, errors: [] }

  if (metrics.length === 0) return result

  const dates = metrics.map(m => m.date)

  // Fetch existing canonical metrics for these dates
  const { data: existing, error: fetchError } = await supabase
    .from('canonical_daily_metrics')
    .select('*')
    .eq('user_id', userId)
    .in('date', dates)

  if (fetchError) {
    result.errors.push(`Failed to fetch existing metrics: ${fetchError.message}`)
    return result
  }

  const existingByDate = new Map((existing || []).map(e => [e.date, e]))

  for (const incoming of metrics) {
    try {
      const existingRecord = existingByDate.get(incoming.date)

      if (existingRecord) {
        // Check if this provider already contributed
        const sources = (existingRecord.sources as Array<{ provider: string; synced_at: string }>) || []
        const existingProviders = sources.map(s => s.provider)

        // Build the existing record as a DailyMetricsCandidate
        const existingCandidate: DailyMetricsCandidate = {
          provider: existingProviders[0] as ProviderName || 'garmin',
          date: existingRecord.date,
          steps: existingRecord.steps,
          total_distance_meters: existingRecord.total_distance_meters,
          active_minutes: existingRecord.active_minutes,
          vigorous_minutes: existingRecord.vigorous_minutes,
          sedentary_minutes: existingRecord.sedentary_minutes,
          active_calories: existingRecord.active_calories,
          total_calories: existingRecord.total_calories,
          resting_hr: existingRecord.resting_hr,
          avg_hr: existingRecord.avg_hr,
          max_hr: existingRecord.max_hr,
          hrv: existingRecord.hrv,
          total_sleep_seconds: existingRecord.total_sleep_seconds,
          deep_sleep_seconds: existingRecord.deep_sleep_seconds,
          light_sleep_seconds: existingRecord.light_sleep_seconds,
          rem_sleep_seconds: existingRecord.rem_sleep_seconds,
          awake_seconds: existingRecord.awake_seconds,
          sleep_score: existingRecord.sleep_score,
          stress_level: existingRecord.stress_level,
          body_battery_high: existingRecord.body_battery_high,
          body_battery_low: existingRecord.body_battery_low,
          body_battery_charged: existingRecord.body_battery_charged,
          body_battery_drained: existingRecord.body_battery_drained,
          vo2max: existingRecord.vo2max,
          fitness_level: existingRecord.fitness_level,
        }

        // Merge
        // A newer reading from the same provider replaces its earlier partial day.
        const merged = mergeDailyMetrics([incoming, existingCandidate])
        const updatedSources = [
          ...sources.filter(s => s.provider !== provider),
          { provider, synced_at: new Date().toISOString() },
        ]

        const { error: updateError } = await supabase
          .from('canonical_daily_metrics')
          .update({
            steps: merged.steps,
            total_distance_meters: merged.total_distance_meters,
            active_minutes: merged.active_minutes,
            vigorous_minutes: merged.vigorous_minutes,
            sedentary_minutes: merged.sedentary_minutes,
            active_calories: merged.active_calories,
            total_calories: merged.total_calories,
            resting_hr: merged.resting_hr,
            avg_hr: merged.avg_hr,
            max_hr: merged.max_hr,
            hrv: merged.hrv,
            total_sleep_seconds: merged.total_sleep_seconds,
            deep_sleep_seconds: merged.deep_sleep_seconds,
            light_sleep_seconds: merged.light_sleep_seconds,
            rem_sleep_seconds: merged.rem_sleep_seconds,
            awake_seconds: merged.awake_seconds,
            sleep_score: merged.sleep_score,
            stress_level: merged.stress_level,
            body_battery_high: merged.body_battery_high,
            body_battery_low: merged.body_battery_low,
            body_battery_charged: merged.body_battery_charged,
            body_battery_drained: merged.body_battery_drained,
            vo2max: merged.vo2max,
            fitness_level: merged.fitness_level,
            sources: updatedSources,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingRecord.id)

        if (updateError) {
          result.errors.push(`Merge failed for ${incoming.date}: ${updateError.message}`)
        } else {
          result.merged++
        }
      } else {
        // Insert new
        const sources = [{ provider, synced_at: new Date().toISOString() }]

        const { error: insertError } = await supabase
          .from('canonical_daily_metrics')
          .insert({
            user_id: userId,
            date: incoming.date,
            steps: incoming.steps,
            total_distance_meters: incoming.total_distance_meters,
            active_minutes: incoming.active_minutes,
            vigorous_minutes: incoming.vigorous_minutes,
            sedentary_minutes: incoming.sedentary_minutes,
            active_calories: incoming.active_calories,
            total_calories: incoming.total_calories,
            resting_hr: incoming.resting_hr,
            avg_hr: incoming.avg_hr,
            max_hr: incoming.max_hr,
            hrv: incoming.hrv,
            total_sleep_seconds: incoming.total_sleep_seconds,
            deep_sleep_seconds: incoming.deep_sleep_seconds,
            light_sleep_seconds: incoming.light_sleep_seconds,
            rem_sleep_seconds: incoming.rem_sleep_seconds,
            awake_seconds: incoming.awake_seconds,
            sleep_score: incoming.sleep_score,
            stress_level: incoming.stress_level,
            body_battery_high: incoming.body_battery_high,
            body_battery_low: incoming.body_battery_low,
            body_battery_charged: incoming.body_battery_charged,
            body_battery_drained: incoming.body_battery_drained,
            vo2max: incoming.vo2max,
            fitness_level: incoming.fitness_level,
            sources,
          })

        if (insertError) {
          result.errors.push(`Insert failed for ${incoming.date}: ${insertError.message}`)
        } else {
          result.inserted++
        }
      }
    } catch (err) {
      result.errors.push(`Unexpected error for ${incoming.date}: ${err}`)
    }
  }

  log('info', `Daily metrics ingestion complete for ${provider}`, {
    userId,
    inserted: result.inserted,
    merged: result.merged,
    errors: result.errors.length,
  })

  return result
}
