/**
 * Coaching Notes & Recovery Recommendations
 *
 * Generates phase-appropriate coaching notes and recovery recommendations
 * based on training phase, health analysis, and user config.
 *
 * Uses a rotating pool system to avoid showing the same notes every week.
 * Week-based rotation ensures variety while keeping notes contextually relevant.
 */

import type { AnalysisResults } from './analyzer'
import { RACE_NAMES } from './constants'

// ─── Coaching Note Pools ─────────────────────────────────────────────────────
// Each phase has a pool of tips. We pick 1-2 per week based on week index.

const BASE_TIPS: string[] = [
  'Keep all runs conversational. If you can\'t chat with a friend, slow down.',
  'Aerobic gains happen at easy effort. The "slow" miles are building your engine.',
  'Think of base phase as filling your tank — you\'ll draw on this fitness later.',
  'Consistency matters more than speed right now. Show up, run easy, repeat.',
  'This is the phase where patience pays off. Trust the slow build.',
  'Easy running builds capillary density and mitochondria — the boring stuff that makes you fast later.',
  'Don\'t chase pace on easy days. Heart rate and effort are better guides right now.',
  'Your aerobic system improves for months at easy effort. No need to rush the process.',
]

const BUILD_TIPS: string[] = [
  'Quality sessions are the priority this phase. Easy days should feel genuinely easy.',
  'You\'re asking more of your body now — fuel and sleep are more important than ever.',
  'The hard sessions make you faster; the easy days let the adaptations happen.',
  'If a tempo feels impossible today, it\'s okay to dial back. One session doesn\'t define your fitness.',
  'Build phase is where your race pace starts to feel real. Lean into the workouts.',
  'Focus on finishing workouts strong rather than starting fast.',
  'Your body adapts between hard sessions, not during them. Respect the recovery.',
  'If legs feel heavy on an easy day, it\'s the build phase working. That\'s normal.',
]

const PEAK_TIPS: string[] = [
  'This is your highest-quality training. Nail the key sessions, be disciplined on easy days.',
  'You\'re near your fittest. Small things matter: sleep, nutrition, hydration.',
  'Peak phase is about sharpening, not building. You can\'t cram fitness now — trust what you\'ve done.',
  'Race pace should start feeling achievable in workouts. That\'s the confidence you need.',
  'Mental rehearsal matters now. Visualize your race going well.',
  'Every hard session is a dress rehearsal. Practice your race-day fueling and pacing.',
  'If you\'re feeling strong, resist adding extra. Save that energy for race day.',
  'Peak fitness is fragile. Protect it with rest and smart decisions.',
]

const TAPER_TIPS: string[] = [
  'Reduced volume feels weird but it\'s working. Your legs are absorbing weeks of training.',
  'You\'ll have restless energy. Channel it into race prep, not extra miles.',
  'Phantom aches are normal during taper. Your body notices things it ignored while training hard.',
  'This is the phase where discipline means running less, not more.',
  'Race readiness comes from rest now, not fitness. The work is done.',
  'Short bursts at race pace keep you sharp without adding fatigue.',
  'Sleep is your superpower this week. Prioritize it above everything else.',
  'Trust the taper. Every great race performance starts with fresh legs.',
]

const MAINTENANCE_TIPS: string[] = [
  'Maintenance mode: stay consistent without grinding. Enjoy the rhythm.',
  'No target race pressure — experiment with routes, paces, or running with friends.',
  'Consistency over intensity. Three easy runs this week builds more fitness than one heroic effort.',
  'This is a great time to work on form, mobility, or cross-training you normally skip.',
  'Sustainable running is the goal. If it feels like a chore, change something up.',
  'Maintenance doesn\'t mean stagnation. You\'re building durability and habits.',
  'Try a new route or surface this week. Variety keeps running fun.',
  'Listen to your body — run more on good days, less on tired days. No pressure.',
]

const RECOVERY_TIPS: string[] = [
  'Recovery phase — easy runs only. Focus on rebuilding safely with gradual progression.',
  'Listen to your body. If anything feels off during a run, it\'s okay to stop or walk.',
  'Rest days aren\'t setbacks — they\'re when your body heals and gets stronger.',
  'Coming back from injury is not linear. Some days will feel better than others.',
  'Be patient. The fitness you\'re building now is more durable for having rested.',
  'Walking is training too. If running doesn\'t feel right, a long walk keeps you moving.',
  'Your only job right now is to arrive at each run feeling the same or better than the last.',
  'No PR attempts. No "testing." Just easy, comfortable movement.',
]

const GENERAL_TIPS: string[] = [
  'Rest days let your body consolidate gains. They\'re as important as the runs.',
  'Hydration and sleep are free performance boosters. Don\'t neglect either.',
  'Warm up with 5 minutes of walking before picking up the pace.',
  'Post-run stretching or foam rolling for 5-10 minutes pays dividends.',
  'Running should enhance your life, not dominate it. Balance matters.',
  'A short, easy run you actually do beats a perfect workout you skip.',
]

const PHASE_TIP_POOLS: Record<string, string[]> = {
  base: BASE_TIPS,
  build: BUILD_TIPS,
  peak: PEAK_TIPS,
  taper: TAPER_TIPS,
  maintenance: MAINTENANCE_TIPS,
  recovery: RECOVERY_TIPS,
  race_week: TAPER_TIPS, // race week uses taper tips
}

/**
 * Pick notes from a pool using week-based rotation.
 * Deterministic: same week index always yields same notes.
 */
function pickFromPool(pool: string[], weekSeed: number, count: number): string[] {
  if (pool.length === 0) return []
  const picked: string[] = []
  for (let i = 0; i < count; i++) {
    const idx = (weekSeed + i * 3) % pool.length // offset by 3 to avoid adjacent picks
    if (!picked.includes(pool[idx])) {
      picked.push(pool[idx])
    }
  }
  return picked
}

/**
 * Get a deterministic week seed from the current date.
 * Changes every Monday so notes rotate weekly.
 */
function getWeekSeed(): number {
  const now = new Date()
  const epoch = new Date('2024-01-01')
  const weeksSinceEpoch = Math.floor((now.getTime() - epoch.getTime()) / (7 * 24 * 60 * 60 * 1000))
  return weeksSinceEpoch
}

/**
 * Generate coaching notes with variety via rotating pools.
 */
export function generateCoachingNotes(
  phase: string,
  weeksToRace: number | null,
  goalType: string,
  recoveryAdjustment: number,
  userRaceName?: string | null,
  runsPerWeek?: number | null
): string[] {
  const notes: string[] = []
  const raceName = userRaceName || RACE_NAMES[goalType] || 'race'
  const weekSeed = getWeekSeed()

  // Lead with a phase-specific contextual note (always relevant)
  if (phase === 'recovery') {
    notes.push('Recovery phase — easy runs only, no speed work. Focus on rebuilding safely with gradual progression.')
  } else if (phase === 'race_week') {
    notes.push(`${raceName} week! Minimal running, maximum rest. Stay calm, trust your training.`)
  } else if (phase === 'taper') {
    const weeksNote = weeksToRace !== null ? ` ${weeksToRace} weeks to go.` : ''
    notes.push(`Taper time for ${raceName}.${weeksNote} Volume is down on purpose — you\'re absorbing the training.`)
  } else if (phase === 'peak') {
    const weeksNote = weeksToRace !== null ? ` ${weeksToRace} weeks to ${raceName}.` : ''
    notes.push(`Peak training week.${weeksNote} Nail your key sessions and recover hard between them.`)
  } else if (phase === 'build') {
    const weeksNote = weeksToRace !== null ? `${weeksToRace} weeks until ${raceName}. ` : ''
    notes.push(`Build phase — ${weeksNote}workouts are getting more specific to your goal.`)
  } else if (phase === 'base') {
    const weeksNote = weeksToRace !== null ? ` ${weeksToRace} weeks out from ${raceName}.` : ''
    notes.push(`Base building phase.${weeksNote} All about easy, consistent miles right now.`)
  } else {
    notes.push(`Maintenance mode — stay consistent and enjoy your running.`)
  }

  // Recovery warning if applicable
  if (recoveryAdjustment < 1.0) {
    notes.push('Your health metrics show some fatigue — this week\'s plan has been slightly adjusted to help you recover.')
  }

  // Add 1-2 rotating tips from the phase pool
  const pool = PHASE_TIP_POOLS[phase] || GENERAL_TIPS
  const rotatingTips = pickFromPool(pool, weekSeed, 2)
  notes.push(...rotatingTips)

  // Add 1 general tip (rotates independently)
  const generalTip = pickFromPool(GENERAL_TIPS, weekSeed + 7, 1)
  if (generalTip.length > 0 && !notes.includes(generalTip[0])) {
    notes.push(generalTip[0])
  }

  return notes
}

/**
 * Generate recovery recommendations
 */
export function generateRecoveryRecommendations(analysis: AnalysisResults, recoveryAdjustment: number): string[] {
  const recs: string[] = []

  if (analysis.sleep.available && analysis.sleep.status === 'concern') {
    recs.push(`Sleep is critical: You're averaging ${analysis.sleep.avg_hours} hours. Aim for 7-8 hours to support recovery.`)
  }

  if (analysis.resting_hr.available && analysis.resting_hr.status === 'concern') {
    recs.push('Elevated resting heart rate detected. Consider extra rest days if fatigue persists.')
  }

  if (analysis.body_battery.available && analysis.body_battery.status === 'concern') {
    recs.push('Body Battery is low. Prioritize sleep and reduce stress where possible.')
  }

  // RPE-based recovery recommendations (only if RPE data available)
  if (analysis.rpe?.available) {
    if (analysis.rpe.trend === 'rising') {
      recs.push('RPE trending up - workouts are feeling harder. Consider swapping a hard session for an easy one.')
    }
    if ((analysis.rpe.fatigue_indicators ?? 0) >= 2) {
      recs.push('High effort with low training effect detected - your body may be under-recovered.')
    }
  }

  if (recoveryAdjustment < 0.85) {
    recs.push('Multiple fatigue indicators present - consider a recovery week with reduced intensity.')
  }

  return recs
}
