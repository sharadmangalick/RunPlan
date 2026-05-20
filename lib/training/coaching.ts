/**
 * Coaching Notes & Recovery Recommendations
 *
 * Generates personalized coaching notes based on the user's specific goal,
 * training phase, current situation (fatigue, weeks to race), and run frequency.
 *
 * Uses layered pools: phase tips + goal-specific tips + situational tips.
 * Week-based deterministic rotation ensures fresh notes each email.
 */

import type { AnalysisResults } from './analyzer'
import { RACE_NAMES } from './constants'

// ─── Phase-Specific Tip Pools ────────────────────────────────────────────────

const BASE_TIPS: string[] = [
  'Keep all runs conversational. If you can\'t chat with a friend, slow down.',
  'Aerobic gains happen at easy effort. The "slow" miles are building your engine.',
  'Think of base phase as filling your tank — you\'ll draw on this fitness later.',
  'Consistency matters more than speed right now. Show up, run easy, repeat.',
  'This is the phase where patience pays off. Trust the slow build.',
  'Easy running builds capillary density and mitochondria — the boring stuff that makes you fast later.',
  'Don\'t chase pace on easy days. Heart rate and effort are better guides right now.',
  'Your aerobic system improves for months at easy effort. No need to rush the process.',
  'Think about your running form on easy days — posture, cadence, foot strike. Low effort = mental bandwidth to focus.',
  'If you feel great and want to run faster, bank that energy. You\'ll need it in later phases.',
  'Base miles are like compound interest — boring in the moment, powerful over time.',
  'The runners who nail base phase race better. The ones who skip it get injured.',
  'Your heart is getting more efficient with every easy mile. Stroke volume is increasing even when pace feels "slow."',
  'Try running by time rather than distance this phase. 30 easy minutes is 30 easy minutes regardless of pace.',
  'If your legs feel tired from yesterday, run slower — not shorter. Time on feet matters more than pace.',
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
  'Tempo runs teach your body to clear lactate faster. They\'re uncomfortably hard but shouldn\'t feel like racing.',
  'Post-workout nutrition matters most now. Get protein and carbs within 30 minutes of hard sessions.',
  'Your easy runs might feel slower than base phase — that\'s because your body is processing harder training. Normal.',
  'Think of each week as a mini-cycle: stress, recover, adapt. The recover part is non-negotiable.',
  'If you\'re dreading a workout, start with the warm-up and see how you feel. Often the body surprises you.',
  'Racing a short tune-up event (parkrun, local 5K) can sharpen fitness and boost confidence mid-build.',
  'This is when your mental toughness develops. Embrace the discomfort in hard sessions — it\'s training your brain too.',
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
  'Your goal pace should feel "controlled hard" in workouts — not maximal. Save max for race day.',
  'Start planning race-day logistics: travel, kit, nutrition, pacing strategy. Reduce unknowns now.',
  'One great workout doesn\'t mean you should add another. The magic is in the restraint.',
  'You\'re sharper than you think. The accumulated fatigue masks your fitness — taper will reveal it.',
  'If a session goes badly, don\'t panic. One workout ≠ your fitness. Check sleep, stress, and fueling.',
  'Practice your race-day warm-up routine in training so it feels automatic on the day.',
  'Your body is ready. This phase is about dialing in the mental game and logistics.',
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
  'Taper madness is real — feeling sluggish, doubting your fitness, phantom injuries. It passes. You\'re ready.',
  'Use the extra time for visualization. See yourself executing your race plan calmly and confidently.',
  'Don\'t try new foods, shoes, or gear during taper week. Stick with what you know.',
  'A short stride session (6-8 x 20sec at race pace) keeps your legs turning over without adding fatigue.',
  'Your fitness won\'t disappear in 1-2 weeks of reduced volume. But your fatigue will.',
  'Write down your race plan: splits, fueling schedule, mantras for tough moments. Having it on paper calms the mind.',
  'If you feel "too good" and want to run hard — that\'s the taper working. Bank it for race day.',
]

const MAINTENANCE_TIPS: string[] = [
  'Maintenance mode: stay consistent without grinding. Enjoy the rhythm.',
  'No target race pressure — experiment with routes, paces, or running with friends.',
  'Consistency over intensity. Three easy runs builds more fitness than one heroic effort.',
  'This is a great time to work on form, mobility, or cross-training you normally skip.',
  'Sustainable running is the goal. If it feels like a chore, change something up.',
  'Maintenance doesn\'t mean stagnation. You\'re building durability and habits.',
  'Try a new route or surface this week. Variety keeps running fun.',
  'Listen to your body — run more on good days, less on tired days. No pressure.',
  'Consider a fun goal: explore a new trail, run to a coffee shop, try a social run group.',
  'Your running fitness has a long half-life at this volume. You\'re not losing anything.',
  'This is a great time to add strength work (squats, lunges, core). It pays dividends when you train harder later.',
  'Without race pressure, focus on running joy. What made you love running in the first place?',
  'Maintenance builds the consistency habit. When you do pick a goal, you\'ll have a launchpad ready.',
  'Try one "adventure run" this month — new trail, run-commute, destination run. Keep it playful.',
  'If motivation dips, shorten the run but still get out the door. 15 minutes always beats zero.',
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
  'Every run should end with you wanting more. That\'s the sign you\'re pacing recovery correctly.',
  'If yesterday\'s run left you sore today, take an extra rest day. No guilt.',
  'Think of recovery as investment, not lost time. You\'re building back stronger foundations.',
  'Cross-training (swimming, cycling, yoga) can maintain cardio while taking impact off your legs.',
  'Track how you feel before and after each run. If the trend is improving, you\'re on the right path.',
  'Avoid comparing yourself to your pre-injury self. That person will come back — on their own timeline.',
  'The hardest part of recovery is mental. You\'re doing harder work than any tempo run right now.',
]

// ─── Goal-Specific Tip Pools ─────────────────────────────────────────────────

const MARATHON_TIPS: string[] = [
  'Marathon training is about fueling as much as fitness. Practice eating on long runs now.',
  'The marathon rewards patience. Running the first half conservatively sets up the second half.',
  'Your long run is the cornerstone workout. Protect it — arrive rested and fueled.',
  'Consider running your long runs at marathon effort (not pace) for the last few miles.',
  'The wall at mile 20 is a fueling problem, not a fitness problem. Practice your race-day nutrition.',
  'Marathon pace should feel boringly easy for the first 10K. That\'s how it should feel race day too.',
  'Training through fatigue is part of marathon prep. You\'ll never feel 100% fresh — that\'s okay.',
  'Think about which shoes you\'ll race in. Train in them at least twice before race day.',
  'Hydration starts days before the marathon, not at the first aid station. Pre-load wisely.',
  'Mental strategies for miles 18-22: break it into smaller segments, focus on form, use mantras.',
]

const HALF_MARATHON_TIPS: string[] = [
  'The half marathon is an aerobic race. If your easy runs are strong, your half will be too.',
  'Half marathon pace should feel "comfortably hard" — faster than easy, slower than all-out.',
  'Tempo runs are your best friend for half marathon fitness. They teach sustained effort.',
  'Unlike the marathon, you don\'t need to fuel mid-race for a half — but hydration still matters.',
  'Your long run doesn\'t need to exceed 13-14 miles for a half. Quality matters more than distance.',
  'Negative splits (running the second half faster) are the smartest half marathon strategy.',
  'Practice your goal pace in the last 2-3 miles of tempo runs. That\'s race-specific fitness.',
  'The half marathon rewards those who start patient. Go out at effort, not pace, on race day.',
  'Consider a 10K race as a tune-up. It builds confidence and sharpens your speed.',
  'Your aerobic threshold is the key limiter for half marathon. Every easy mile raises it.',
]

const FIVE_K_TIPS: string[] = [
  '5K racing is about speed and pain tolerance. Short intervals (400m-800m) build both.',
  'Don\'t neglect easy miles for 5K training. Your aerobic base supports faster speeds.',
  'A 5K is short enough that you can race it frequently. Use local parkruns as fitness checks.',
  '5K pace should feel unsustainable for more than 20 minutes. That\'s the right effort.',
  'Strides (20-30sec accelerations) at the end of easy runs build leg speed without fatigue.',
  'For 5K, your warm-up matters more than you think. Arrive at the line ready to run fast from step one.',
  'Hill repeats build 5K-specific power. Even 6-8 short hill sprints once a week makes a difference.',
  'If you can run a strong 5K, everything longer becomes more comfortable. It\'s the rising tide.',
  'Recovery between hard sessions is crucial for 5K training. Two quality days per week is plenty.',
  'Consider your cadence. For 5K pace, a slightly higher turnover is usually more efficient.',
]

const TEN_K_TIPS: string[] = [
  '10K pace sits between tempo and 5K effort. It should feel sustainably hard.',
  'Tempo runs at slightly slower than 10K pace build the endurance backbone of your race.',
  'The 10K rewards consistency in training. Four solid weeks beats one hero week.',
  'Try cruise intervals (1K repeats at 10K pace with short rest) to build race-specific fitness.',
  'A strong 10K comes from aerobic fitness + a dash of speed. Don\'t neglect either.',
  'The 10K is long enough that pacing matters. Go out even or slightly conservative.',
  'Long runs of 8-10 miles build the endurance platform for a fast 10K finish.',
  'Use a 5K as a sharpener 2-3 weeks before your 10K goal race.',
  'The last 2K of a 10K is where races are won. Practice finishing strong in workouts.',
  'Recovery runs the day after hard sessions keep blood flowing without adding stress.',
]

const BUILD_MILEAGE_TIPS: string[] = [
  'Building mileage safely follows the 10% rule — but even slower progression is smarter.',
  'Every 3-4 weeks, take a down week (reduce volume 20%). Your body needs consolidation time.',
  'Add miles to your shortest runs first, not your longest. Spread the load.',
  'If you\'re increasing weekly mileage, keep ALL runs easy. Volume and intensity don\'t go up together.',
  'Your body adapts to mileage on a 2-3 week delay. How you feel today reflects training from 2 weeks ago.',
  'Mileage building is about consistency over months, not aggressive weeks. Think quarterly, not weekly.',
  'Consider adding a short double (morning + evening) rather than making one run longer.',
  'Soft surfaces (trails, grass) reduce impact when building volume. Save road for key sessions.',
  'Sleeplessness, irritability, and dead legs are signs you\'re adding volume too fast. Back off.',
  'The goal isn\'t maximum mileage — it\'s sustainable mileage you can maintain without breaking.',
]

const GET_FASTER_TIPS: string[] = [
  'Getting faster requires running slowly most of the time. Hard days hard, easy days easy.',
  'Speed comes from consistent training over months, not one magic workout.',
  'Strides after easy runs (6x 20sec fast, full recovery) build neuromuscular speed without fatigue.',
  'Track your easy pace over time. If it gets faster at the same effort, you\'re improving.',
  'Tempo runs teach your body to sustain faster paces. They\'re uncomfortable but not brutal.',
  'One hard session per week, done well, is more effective than three mediocre ones.',
  'Hill work builds strength and running economy. Even one hill session per week helps.',
  'Don\'t judge fitness by how easy days feel. Test yourself in workouts, not on recovery runs.',
  'Progressive runs (start easy, finish at tempo) build finishing speed and mental toughness.',
  'Rest isn\'t the opposite of speed. It\'s what enables it. Sleep 7-8 hours consistently.',
]

const GOAL_TIP_POOLS: Record<string, string[]> = {
  'marathon': MARATHON_TIPS,
  'half_marathon': HALF_MARATHON_TIPS,
  '5k': FIVE_K_TIPS,
  '10k': TEN_K_TIPS,
  'build_mileage': BUILD_MILEAGE_TIPS,
  'get_faster': GET_FASTER_TIPS,
  'base_building': BUILD_MILEAGE_TIPS,
}

// ─── Situational Tips (contextual to the runner's current state) ─────────────

const FATIGUE_TIPS: string[] = [
  'Your body is asking for more recovery. Honor that — skipping a day now prevents missing a week later.',
  'Fatigue isn\'t failure. It means your training is creating stimulus. Rest lets you absorb it.',
  'Consider today a "minimum effective dose" day. Do just enough to maintain the habit.',
  'When health metrics show fatigue, the smartest athletes rest. The stubborn ones get injured.',
  'Extra sleep is the cheapest, most effective recovery tool you have. Prioritize it tonight.',
  'If you\'re fatigued, focus on the non-running recovery: hydration, nutrition, sleep, stress management.',
  'A gentle walk or yoga session can boost recovery without adding training load.',
  'Fatigue usually resolves in 2-3 days with proper rest. Don\'t panic — adjust and bounce back.',
]

const LOW_FREQUENCY_TIPS: string[] = [
  'With fewer running days, each run carries more importance. Arrive at them well-rested and focused.',
  'Running 2-3 days per week is sustainable long-term. You\'re building a durable running habit.',
  'Cross-training on non-run days (cycling, swimming) maintains cardio without impact stress.',
  'Fewer runs = more recovery between them. You should feel fresh at the start of each run.',
  'Quality over quantity works especially well at lower frequencies. Make each run purposeful.',
  'Strength training on off-days complements low-frequency running perfectly.',
]

const HIGH_FREQUENCY_TIPS: string[] = [
  'With 5+ runs per week, the easy days MUST be truly easy. Don\'t let them creep up in effort.',
  'At higher frequency, nutrition timing matters more. Fuel before and recover after each session.',
  'A double-day (short morning + main afternoon) can be less stressful than one longer run.',
  'When running most days, one full rest day per week is non-negotiable for long-term health.',
  'Listen for early warning signs: persistent fatigue, elevated HR, poor sleep. Catch them early.',
  'Higher frequency means more opportunities to practice form. Stay mindful of your mechanics.',
]

const CLOSE_TO_RACE_TIPS: string[] = [
  'You\'re almost there. Everything you do now should serve race day — nothing extra.',
  'Lay out your race kit this week. Check everything: shoes, watch, fuel, bib pins.',
  'Review the course profile one more time. Know where the hills, aid stations, and crowds are.',
  'Stick to foods you know this week. No experiments. Race day is not for surprises.',
  'Visualize your race: the start, the middle grind, the strong finish. See it going well.',
  'If you feel antsy and under-trained, that\'s normal pre-race anxiety. Your body is ready.',
  'Plan your race-day morning: alarm time, breakfast, travel, warm-up. Remove all decisions from race morning.',
  'Write yourself a note with 3 mantras for tough moments. Pull them out when you need them.',
]

const FAR_FROM_RACE_TIPS: string[] = [
  'You have plenty of time. Focus on building habits now that will carry you through harder phases.',
  'Don\'t peek at your race pace yet. Right now, easy effort is all that matters.',
  'Long-term consistency beats short-term intensity. You\'re playing the long game.',
  'Use this time to experiment with gear, nutrition, and routes. Find what works for you.',
  'Being far from race day is a luxury. You can absorb training stress gradually without pressure.',
]

const PHASE_TIP_POOLS: Record<string, string[]> = {
  base: BASE_TIPS,
  build: BUILD_TIPS,
  peak: PEAK_TIPS,
  taper: TAPER_TIPS,
  maintenance: MAINTENANCE_TIPS,
  recovery: RECOVERY_TIPS,
  race_week: TAPER_TIPS,
}

// ─── Utilities ───────────────────────────────────────────────────────────────

/**
 * Pick notes from a pool using week-based rotation.
 * Deterministic: same week index always yields same notes.
 */
function pickFromPool(pool: string[], weekSeed: number, count: number): string[] {
  if (pool.length === 0) return []
  const picked: string[] = []
  for (let i = 0; i < count; i++) {
    const idx = (weekSeed + i * 3) % pool.length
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

// ─── Main Generator ──────────────────────────────────────────────────────────

/**
 * Generate coaching notes personalized to the user's goal, phase, and situation.
 *
 * Structure:
 * 1. Phase context note (always)
 * 2. Situational note if applicable (fatigue, weeks-to-race, frequency)
 * 3. Goal-specific tip (rotates weekly)
 * 4. Phase-specific tip (rotates weekly)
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

  // 1. Lead with phase-specific contextual note
  if (phase === 'recovery') {
    notes.push('Recovery phase — easy runs only, no speed work. Focus on rebuilding safely with gradual progression.')
  } else if (phase === 'race_week') {
    notes.push(`${raceName} week! Minimal running, maximum rest. Stay calm, trust your training.`)
  } else if (phase === 'taper') {
    const weeksNote = weeksToRace !== null ? ` ${weeksToRace} weeks to go.` : ''
    notes.push(`Taper time for ${raceName}.${weeksNote} Volume is down on purpose — you're absorbing the training.`)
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
    notes.push('Maintenance mode — stay consistent and enjoy your running.')
  }

  // 2. Situational note based on current state
  if (recoveryAdjustment < 1.0) {
    const fatigueTip = pickFromPool(FATIGUE_TIPS, weekSeed, 1)
    notes.push(fatigueTip[0] || 'Your health metrics show some fatigue — this week\'s plan has been slightly adjusted to help you recover.')
  }

  if (weeksToRace !== null && weeksToRace <= 3 && phase !== 'race_week') {
    const closeRaceTip = pickFromPool(CLOSE_TO_RACE_TIPS, weekSeed + 2, 1)
    notes.push(closeRaceTip[0])
  } else if (weeksToRace !== null && weeksToRace > 12) {
    const farTip = pickFromPool(FAR_FROM_RACE_TIPS, weekSeed + 2, 1)
    notes.push(farTip[0])
  }

  // Frequency-aware tip
  const runs = runsPerWeek || 4
  if (runs <= 3) {
    const lowFreqTip = pickFromPool(LOW_FREQUENCY_TIPS, weekSeed + 5, 1)
    notes.push(lowFreqTip[0])
  } else if (runs >= 6) {
    const highFreqTip = pickFromPool(HIGH_FREQUENCY_TIPS, weekSeed + 5, 1)
    notes.push(highFreqTip[0])
  }

  // 3. Goal-specific tip (rotates weekly)
  const goalPool = GOAL_TIP_POOLS[goalType]
  if (goalPool && goalPool.length > 0) {
    const goalTip = pickFromPool(goalPool, weekSeed + 11, 1)
    if (goalTip[0] && !notes.includes(goalTip[0])) {
      notes.push(goalTip[0])
    }
  }

  // 4. Phase-specific tip (rotates weekly, different offset from goal tip)
  const phasePool = PHASE_TIP_POOLS[phase] || MAINTENANCE_TIPS
  const phaseTip = pickFromPool(phasePool, weekSeed + 17, 1)
  if (phaseTip[0] && !notes.includes(phaseTip[0])) {
    notes.push(phaseTip[0])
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
