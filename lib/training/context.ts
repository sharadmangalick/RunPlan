import { createHash } from 'node:crypto'
import { assertCurrentFitnessSource } from '@/lib/data/source-access'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { TrainingConfig, UserProfile } from '@/lib/database.types'
import { getCanonicalData } from '@/lib/data/canonical-store'
import { analyzeTrainingData } from './analyzer'
import { generateTrainingPlan, getTrainingPhase, calculateRecoveryAdjustment, getRecoveryConcerns, type TrainingPlan } from './planner'
import { computeAdaptations, type Insight } from './adaptations'
import { RACE_DISTANCES, PHASE_MULTIPLIERS, INTENSITY_MULTIPLIERS } from './constants'
import { localDate, planWeekStart, DEFAULT_TIME_ZONE } from '@/lib/dates'
import { describeDataFreshness,getUserSourceStatus,getUserSyncStatus } from '@/lib/data/freshness'

const PLAN_VERSION = 'canonical-v5'
export class MissingTrainingConfigError extends Error {}

async function revision(supabase: SupabaseClient, userId: string): Promise<number> {
  const { data,error } = await supabase.from('fitness_data_state').select('revision').eq('user_id',userId).maybeSingle()
  if (error) throw new Error(`Failed to read data revision: ${error.message}`)
  return data?.revision || 0
}

export function planInputVersion(config: TrainingConfig, profile: Pick<UserProfile,'timezone' | 'distance_unit' | 'preferred_platform'>, dataRevision: number, week: string, today: string): string {
  return createHash('sha256').update(JSON.stringify({ version:PLAN_VERSION,config,profile,dataRevision,week,today })).digest('hex')
}

export async function getTrainingContext(supabase: SupabaseClient, userId: string, options: { force?:boolean; upcomingOnSunday?:boolean; now?:Date } = {}) {
  const now = options.now || new Date()
  for (let attempt = 0; attempt < 3; attempt++) {
    const initialRevision = await revision(supabase,userId)
    const [configResult,profileResult] = await Promise.all([
      supabase.from('training_configs').select('*').eq('user_id',userId).maybeSingle(),
      supabase.from('user_profiles').select('*').eq('id',userId).single(),
    ])
    if (configResult.error) throw new Error(configResult.error.message)
    if (profileResult.error) throw new Error(profileResult.error.message)
    if (!configResult.data) throw new MissingTrainingConfigError('Complete your training goals first')
    const config = configResult.data as TrainingConfig
    const profile = profileResult.data as UserProfile
    await assertCurrentFitnessSource(supabase,userId,profile)
    const timeZone = profile.timezone || DEFAULT_TIME_ZONE
    const weekStart = planWeekStart(now,timeZone,options.upcomingOnSunday ?? true)
    const today = localDate(now,timeZone)
    const platformData = await getCanonicalData(supabase,userId,43,timeZone)
    const [sourceStatus,syncStatus] = await Promise.all([getUserSourceStatus(supabase,userId),getUserSyncStatus(supabase,userId)])
    const dataFreshness = describeDataFreshness(platformData,now,sourceStatus,syncStatus)
    if (initialRevision !== await revision(supabase,userId)) continue
    const inputVersion = planInputVersion(config,{ timezone:timeZone,distance_unit:profile.distance_unit,preferred_platform:profile.preferred_platform },initialRevision,weekStart,today)
    const analysis = analyzeTrainingData(platformData)
    const weeksToRace = config.goal_date ? Math.max(0,Math.floor((new Date(config.goal_date).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 604800000)) : null
    const phase = config.goal_category === 'race' ? getTrainingPhase(weeksToRace,config.taper_weeks ?? 3)
      : config.goal_type === 'maintain_fitness' ? 'maintenance' : config.goal_type === 'get_faster' ? 'peak' : config.goal_type === 'return_from_injury' ? 'recovery' : 'build'
    const raceDistance = config.custom_distance_miles || RACE_DISTANCES[config.goal_type] || 26.2
    const platform = 'garmin'
    const adaptations = computeAdaptations(analysis,platformData,phase,config.goal_time_minutes ? config.goal_time_minutes / raceDistance : null,null,config.preferred_long_run_day)
    const { data:cached,error:cacheError } = await supabase.from('plan_history').select('plan_json,created_at,input_version,insights_json')
      .eq('user_id',userId).eq('week_start_date',weekStart).maybeSingle()
    if (cacheError) throw new Error(`Failed to read weekly plan snapshot: ${cacheError.message}`)
    if (!options.force && cached?.input_version === inputVersion) {
      if (initialRevision !== await revision(supabase,userId)) continue
      return { plan:cached.plan_json as TrainingPlan,analysis,platformData,config,profile,weekStart,inputVersion,
        cached:true,generatedAt:cached.created_at as string,insights:(cached.insights_json || []) as Insight[],adaptations,dataFreshness }
    }
    const plan = generateTrainingPlan(config,analysis,profile.distance_unit || 'mi',adaptations,{ today,weekStart })
    const generatedAt = now.toISOString()
    if (initialRevision !== await revision(supabase,userId)) continue
    const { error:historyError } = await supabase.from('plan_history').upsert({ user_id:userId,week_start_date:weekStart,
      plan_json:plan,analysis_json:analysis,insights_json:adaptations.insights,input_version:inputVersion,created_at:generatedAt },{ onConflict:'user_id,week_start_date' })
    if (historyError) throw new Error(`Failed to save weekly plan snapshot: ${historyError.message}`)
    const { error:saveError } = await supabase.from('generated_plans').upsert({ user_id:userId,week_start_date:weekStart,plan_json:plan,analysis_json:analysis,
      insights_json:adaptations.insights,input_version:inputVersion,created_at:generatedAt },{ onConflict:'user_id' })
    if (saveError) throw new Error(`Failed to cache plan: ${saveError.message}`)
    const recoveryAdjustment = calculateRecoveryAdjustment(analysis)
    if (recoveryAdjustment < 1) {
      const { error:modificationError } = await supabase.from('plan_modifications').upsert({ user_id:userId,week_start_date:weekStart,
        original_mileage:Math.round(config.current_weekly_mileage * (PHASE_MULTIPLIERS[phase] || 1) * (INTENSITY_MULTIPLIERS[config.intensity_preference] || 1)),
        adjusted_mileage:plan.week_summary.total_miles,recovery_adjustment:recoveryAdjustment,concerns:getRecoveryConcerns(analysis),phase },{ onConflict:'user_id,week_start_date' })
      if (modificationError) throw new Error(`Failed to record plan adjustment: ${modificationError.message}`)
    }
    return { plan,analysis,platformData,config,profile,weekStart,inputVersion,cached:false,generatedAt,insights:adaptations.insights,adaptations,dataFreshness }
  }
  throw new Error('Fitness data changed during plan generation; retry required')
}
