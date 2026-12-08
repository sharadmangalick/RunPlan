'use client'

import { useState } from 'react'
import { createBrowserClient } from '@/lib/supabase-browser'
import { trackGoalConfigured } from '@/components/GoogleAnalytics'
import { displayDistance, distanceLabel, type DistanceUnit } from '@/lib/platforms/interface'
import { RACE_DISTANCES as BASE_RACE_DISTANCES } from '@/lib/training/constants'

interface GoalWizardProps {
  initialConfig?: any
  calculatedMileage?: number | null      // Pre-calculated from platform data
  mileageConfidence?: 'high' | 'medium' | 'low' | null  // Confidence in calculated mileage
  distanceUnit?: DistanceUnit
  onClose: () => void
  onSave: () => void
  onPlanGenerate?: () => void  // Optional callback to trigger plan generation after saving
  embedded?: boolean  // When true, renders without modal wrapper for embedding in onboarding
}

const RACE_DISTANCES: Record<string, number> = {
  ...BASE_RACE_DISTANCES,
  'custom': 0,
}

export default function GoalWizard({ initialConfig, calculatedMileage, mileageConfidence, distanceUnit: initialDistanceUnit = 'mi', onClose, onSave, onPlanGenerate, embedded = false }: GoalWizardProps) {
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [generatingPlan, setGeneratingPlan] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Form state
  const [goalCategory, setGoalCategory] = useState<'race' | 'non_race'>(
    initialConfig?.goal_category || 'race'
  )
  const [goalType, setGoalType] = useState(initialConfig?.goal_type || 'marathon')
  const [goalDate, setGoalDate] = useState(() => {
    if (initialConfig?.goal_date) return initialConfig.goal_date
    const future = new Date()
    future.setDate(future.getDate() + 84) // 12 weeks
    return future.toISOString().split('T')[0]
  })
  const [goalHours, setGoalHours] = useState(
    initialConfig?.goal_time_minutes ? Math.floor(initialConfig.goal_time_minutes / 60) : 3
  )
  const [goalMinutes, setGoalMinutes] = useState(
    initialConfig?.goal_time_minutes ? initialConfig.goal_time_minutes % 60 : 45
  )
  const [currentMileage, setCurrentMileage] = useState(
    initialConfig?.current_weekly_mileage ?? calculatedMileage ?? 20
  )
  const [targetMileage, setTargetMileage] = useState(initialConfig?.target_weekly_mileage || 50)
  const [experienceLevel, setExperienceLevel] = useState(initialConfig?.experience_level || 'intermediate')
  const [longRunDay, setLongRunDay] = useState(initialConfig?.preferred_long_run_day || 'sunday')
  const [raceName, setRaceName] = useState(initialConfig?.race_name || '')
  const [customDistanceMiles, setCustomDistanceMiles] = useState(initialConfig?.custom_distance_miles || 10)
  const [taperWeeks, setTaperWeeks] = useState(initialConfig?.taper_weeks ?? 3)
  const [runsPerWeek, setRunsPerWeek] = useState<number | null>(initialConfig?.runs_per_week ?? null)
  const [emailDay, setEmailDay] = useState(initialConfig?.email_day || 'sunday')
  const [emailEnabled, setEmailEnabled] = useState(initialConfig?.email_enabled ?? true)
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>(initialDistanceUnit)

  const supabase = createBrowserClient()

  // Calculate pace (always calculate from miles, then convert for display)
  const calculatePace = () => {
    const totalMinutes = goalHours * 60 + goalMinutes
    const distanceMiles = (goalType === 'custom' || goalType === 'ultra') ? customDistanceMiles : (RACE_DISTANCES[goalType] || 26.2)
    if (!distanceMiles || distanceMiles <= 0) return '--:--'
    const distanceInUnit = distanceUnit === 'km' ? distanceMiles * 1.60934 : distanceMiles
    const pacePerUnit = totalMinutes / distanceInUnit
    const mins = Math.floor(pacePerUnit)
    const secs = Math.round((pacePerUnit - mins) * 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  const handleSave = async () => {
    setError(null)
    setLoading(true)

    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Not authenticated')

      const raceLabel = goalType === 'custom'
        ? (raceName || 'Custom Race')
        : goalType.replace(/_/g, ' ')

      const config = {
        user_id: user.id,
        goal_category: goalCategory,
        goal_type: goalType,
        goal_date: goalCategory === 'race' ? goalDate : null,
        goal_time_minutes: goalCategory === 'race' ? goalHours * 60 + goalMinutes : null,
        goal_target: goalCategory === 'race'
          ? `${goalHours}:${goalMinutes.toString().padStart(2, '0')} ${raceLabel}`
          : goalType.replace(/_/g, ' '),
        race_name: goalCategory === 'race' && raceName ? raceName : null,
        custom_distance_miles: (goalType === 'custom' || goalType === 'ultra') ? customDistanceMiles : null,
        target_weekly_mileage: goalType === 'build_mileage' ? targetMileage : null,
        current_weekly_mileage: currentMileage,
        runs_per_week: runsPerWeek,
        experience_level: experienceLevel,
        preferred_long_run_day: longRunDay,
        taper_weeks: goalCategory === 'race' ? taperWeeks : 3,
        email_day: emailDay,
        email_enabled: emailEnabled,
      }

      const { error } = await (supabase as any)
        .from('training_configs')
        .upsert(config, { onConflict: 'user_id' })

      if (error) throw error

      // Save distance unit to user_profiles
      await (supabase as any)
        .from('user_profiles')
        .update({ distance_unit: distanceUnit })
        .eq('id', user.id)

      // Track goal configuration
      trackGoalConfigured()

      // Trigger plan generation if callback is provided
      if (onPlanGenerate) {
        setGeneratingPlan(true)
        try {
          await onPlanGenerate()
        } catch {
          // Plan generation errors are handled by the parent
        }
        setGeneratingPlan(false)
      }

      onSave()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration')
    } finally {
      setLoading(false)
    }
  }

  // Content that's shared between modal and embedded modes
  const wizardContent = (
    <>
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm mb-4">
          {error}
        </div>
      )}

      {/* Step 1: Goal Category */}
      {step === 1 && (
        <div className="space-y-4">
          <h3 className="text-lg font-semibold text-gray-900">What's your goal?</h3>

          <div className="grid grid-cols-2 gap-4">
            <button
              onClick={() => setGoalCategory('race')}
              className={`p-4 rounded-xl border-2 text-center transition-all ${
                goalCategory === 'race'
                  ? 'border-primary bg-primary/5'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <div className="text-3xl mb-2">🏁</div>
              <div className="font-semibold">Race Goal</div>
              <div className="text-sm text-gray-500">Training for a specific race</div>
            </button>

            <button
              onClick={() => setGoalCategory('non_race')}
              className={`p-4 rounded-xl border-2 text-center transition-all ${
                goalCategory === 'non_race'
                  ? 'border-primary bg-primary/5'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <div className="text-3xl mb-2">📈</div>
              <div className="font-semibold">Fitness Goal</div>
              <div className="text-sm text-gray-500">Build mileage or maintain</div>
            </button>
          </div>

          {goalCategory === 'race' && (
            <>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Race Distance</label>
                <select
                  value={goalType}
                  onChange={(e) => {
                    const val = e.target.value
                    setGoalType(val)
                    if (val === 'ultra' && customDistanceMiles < 26.3) {
                      setCustomDistanceMiles(31.1) // default to 50K
                    }
                  }}
                  className="input-field"
                >
                  <option value="5k">5K (3.1 mi / 5.0 km)</option>
                  <option value="10k">10K (6.2 mi / 10.0 km)</option>
                  <option value="half_marathon">Half Marathon (13.1 mi / 21.1 km)</option>
                  <option value="marathon">Marathon (26.2 mi / 42.2 km)</option>
                  <option value="ultra">Ultra (anything beyond marathon)</option>
                  <option value="custom">Custom Distance</option>
                </select>
              </div>

              {(goalType === 'custom' || goalType === 'ultra') && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Race Distance ({distanceUnit === 'km' ? 'km' : 'miles'})
                  </label>
                  <input
                    type="number"
                    min={goalType === 'ultra' ? (distanceUnit === 'km' ? '42.3' : '26.3') : '0.1'}
                    max="500"
                    step="0.1"
                    value={distanceUnit === 'km' ? Math.round(customDistanceMiles * 1.60934 * 10) / 10 : customDistanceMiles}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value) || 0
                      setCustomDistanceMiles(distanceUnit === 'km' ? Math.round(val / 1.60934 * 10) / 10 : val)
                    }}
                    className="input-field"
                    placeholder={goalType === 'ultra'
                      ? (distanceUnit === 'km' ? 'e.g. 50, 100, 160' : 'e.g. 31, 50, 100')
                      : (distanceUnit === 'km' ? 'e.g. 15' : 'e.g. 10')}
                  />
                  {goalType === 'ultra' && (
                    <p className="text-xs text-gray-500 mt-1">Common ultras: 50K (31.1 mi), 50 mi, 100K (62.1 mi), 100 mi</p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Race Name <span className="text-gray-400 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={raceName}
                  onChange={(e) => setRaceName(e.target.value)}
                  className="input-field"
                  placeholder="e.g. Boston Marathon, Local 10K"
                  maxLength={100}
                />
                <p className="text-xs text-gray-500 mt-1">Personalizes your training plan and emails</p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Target Finish Time</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    max="24"
                    value={goalHours}
                    onChange={(e) => setGoalHours(parseInt(e.target.value) || 0)}
                    className="input-field w-20 text-center"
                  />
                  <span className="text-gray-500">:</span>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    value={goalMinutes}
                    onChange={(e) => setGoalMinutes(parseInt(e.target.value) || 0)}
                    className="input-field w-20 text-center"
                  />
                </div>
                <div className="mt-2 p-3 bg-gray-50 rounded-lg text-sm">
                  Target pace: <strong className="text-primary">{calculatePace()}{distanceUnit === 'km' ? '/km' : '/mile'}</strong>
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Race Date</label>
                <input
                  type="date"
                  value={goalDate}
                  onChange={(e) => setGoalDate(e.target.value)}
                  min={new Date().toISOString().split('T')[0]}
                  className="input-field"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Taper Length</label>
                <select
                  value={taperWeeks}
                  onChange={(e) => setTaperWeeks(parseInt(e.target.value))}
                  className="input-field"
                >
                  <option value={1}>1 week (short races / experienced)</option>
                  <option value={2}>2 weeks (half marathon / moderate)</option>
                  <option value={3}>3 weeks (marathon+ / recommended)</option>
                </select>
                <p className="text-xs text-gray-500 mt-1">How many weeks to reduce volume before race day</p>
              </div>
            </>
          )}

          {goalCategory === 'non_race' && (
            <>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Goal Type</label>
                <select
                  value={goalType}
                  onChange={(e) => setGoalType(e.target.value)}
                  className="input-field"
                >
                  <option value="build_mileage">Build Weekly Mileage</option>
                  <option value="get_faster">Get Faster</option>
                  <option value="maintain_fitness">Maintain Current Fitness</option>
                  <option value="base_building">Base Building</option>
                  <option value="return_from_injury">Return from Injury</option>
                </select>
              </div>

              {goalType === 'build_mileage' && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Target Weekly {distanceUnit === 'km' ? 'Volume (km)' : 'Mileage'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="150"
                    value={distanceUnit === 'km' ? Math.round(targetMileage * 1.60934) : targetMileage}
                    onChange={(e) => {
                      const val = e.target.value === '' ? 0 : parseInt(e.target.value)
                      setTargetMileage(distanceUnit === 'km' ? Math.round(val / 1.60934) : val)
                    }}
                    className="input-field"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Step 2: Training Profile */}
      {step === 2 && (
        <div className="space-y-4">
          <h3 className="text-lg font-semibold text-gray-900">Your Training Profile</h3>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Current Weekly {distanceUnit === 'km' ? 'Volume (km)' : 'Mileage'}
            </label>
            <input
              type="number"
              min="0"
              max="150"
              value={distanceUnit === 'km' ? Math.round(currentMileage * 1.60934) : currentMileage}
              onChange={(e) => {
                const val = e.target.value === '' ? 0 : parseInt(e.target.value)
                // Always store in miles internally
                setCurrentMileage(distanceUnit === 'km' ? Math.round(val / 1.60934) : val)
              }}
              className="input-field"
            />
            {calculatedMileage && !initialConfig?.current_weekly_mileage && (
              <p className="text-sm text-gray-500 mt-1">
                Based on your last 4 weeks of training
                {mileageConfidence === 'low' && ' (limited data)'}
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              How many days per week do you run?
            </label>
            <select
              value={runsPerWeek ?? ''}
              onChange={(e) => setRunsPerWeek(e.target.value === '' ? null : parseInt(e.target.value))}
              className="input-field"
            >
              <option value="">Auto (4-5 days)</option>
              <option value="2">2 days</option>
              <option value="3">3 days</option>
              <option value="4">4 days</option>
              <option value="5">5 days</option>
              <option value="6">6 days</option>
              <option value="7">7 days</option>
            </select>
            <p className="text-sm text-gray-500 mt-1">
              Your plan will match your preferred schedule
            </p>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">Experience Level</label>
            <select
              value={experienceLevel}
              onChange={(e) => setExperienceLevel(e.target.value)}
              className="input-field"
            >
              <option value="beginner">Beginner (less than 1 year running)</option>
              <option value="intermediate">Intermediate (1-3 years)</option>
              <option value="advanced">Advanced (3+ years)</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Preferred Long Run Day
            </label>
            <select
              value={longRunDay}
              onChange={(e) => setLongRunDay(e.target.value)}
              className="input-field"
            >
              <option value="saturday">Saturday</option>
              <option value="sunday">Sunday</option>
            </select>
          </div>
        </div>
      )}

      {/* Step 3: Email Preferences */}
      {step === 3 && (
        <div className="space-y-4">
          <h3 className="text-lg font-semibold text-gray-900">Preferences</h3>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Distance Unit
            </label>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setDistanceUnit('mi')}
                className={`flex-1 py-2 px-4 rounded-lg border-2 text-center font-medium transition-all ${
                  distanceUnit === 'mi'
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-gray-200 text-gray-600 hover:border-gray-300'
                }`}
              >
                Miles
              </button>
              <button
                type="button"
                onClick={() => setDistanceUnit('km')}
                className={`flex-1 py-2 px-4 rounded-lg border-2 text-center font-medium transition-all ${
                  distanceUnit === 'km'
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-gray-200 text-gray-600 hover:border-gray-300'
                }`}
              >
                Kilometers
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Send Training Email On
            </label>
            <select
              value={emailDay}
              onChange={(e) => setEmailDay(e.target.value)}
              className="input-field"
            >
              <option value="sunday">Sunday</option>
              <option value="monday">Monday</option>
              <option value="saturday">Saturday</option>
            </select>
          </div>

          <div className="flex items-center gap-3 p-4 bg-gray-50 rounded-lg">
            <input
              type="checkbox"
              id="emailEnabled"
              checked={emailEnabled}
              onChange={(e) => setEmailEnabled(e.target.checked)}
              className="w-5 h-5 rounded text-primary"
            />
            <label htmlFor="emailEnabled" className="text-gray-700">
              Enable weekly training emails
            </label>
          </div>

          {/* Summary */}
          <div className="p-4 bg-primary/5 rounded-lg">
            <h4 className="font-semibold text-gray-900 mb-3">Summary</h4>
            <div className="space-y-2 text-sm">
              <div className="flex flex-col sm:flex-row sm:justify-between">
                <span className="text-gray-600">Goal</span>
                <span className="font-medium">
                  {goalCategory === 'race'
                    ? `${raceName || goalType.replace(/_/g, ' ')} - ${goalHours}:${goalMinutes.toString().padStart(2, '0')}`
                    : goalType.replace(/_/g, ' ')}
                </span>
              </div>
              {goalCategory === 'race' && (goalType === 'custom' || goalType === 'ultra') && (
                <div className="flex flex-col sm:flex-row sm:justify-between">
                  <span className="text-gray-600">Distance</span>
                  <span className="font-medium">{displayDistance(customDistanceMiles, distanceUnit)} {distanceLabel(distanceUnit)}</span>
                </div>
              )}
              {goalCategory === 'race' && (
                <>
                  <div className="flex flex-col sm:flex-row sm:justify-between">
                    <span className="text-gray-600">Race Date</span>
                    <span className="font-medium">{new Date(goalDate).toLocaleDateString()}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between">
                    <span className="text-gray-600">Taper</span>
                    <span className="font-medium">{taperWeeks} week{taperWeeks !== 1 ? 's' : ''}</span>
                  </div>
                </>
              )}
              <div className="flex flex-col sm:flex-row sm:justify-between">
                <span className="text-gray-600">Weekly {distanceUnit === 'km' ? 'Volume' : 'Mileage'}</span>
                <span className="font-medium">{displayDistance(currentMileage, distanceUnit, 0)} {distanceLabel(distanceUnit)}</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:justify-between">
                <span className="text-gray-600">Run Frequency</span>
                <span className="font-medium">{runsPerWeek ? `${runsPerWeek} days/week` : 'Auto (4-5 days)'}</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:justify-between">
                <span className="text-gray-600">Email Day</span>
                <span className="font-medium capitalize">{emailDay}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation */}
      <div className="flex justify-between mt-6 pt-4 border-t">
        {step > 1 ? (
          <button onClick={() => setStep(step - 1)} className="btn-secondary">
            ← Back
          </button>
        ) : (
          <div />
        )}

        {step < 3 ? (
          <button onClick={() => setStep(step + 1)} className="btn-primary">
            Next →
          </button>
        ) : (
          <button
            onClick={handleSave}
            disabled={loading || generatingPlan}
            className="btn-primary disabled:opacity-50"
          >
            {loading ? 'Saving...' : generatingPlan ? 'Creating Your Plan...' : 'Save Goals'}
          </button>
        )}
      </div>
    </>
  )

  // Embedded mode: render without modal wrapper
  if (embedded) {
    return (
      <div className="space-y-4">
        {wizardContent}
      </div>
    )
  }

  // Modal mode: render with full modal wrapper
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-xl my-2 sm:my-8">
        <div className="gradient-primary p-6 rounded-t-2xl">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-white">Training Goals Wizard</h2>
              <p className="text-white/80 text-sm mt-1">Step {step} of 3</p>
            </div>
            <button onClick={onClose} className="text-white/80 hover:text-white">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Step Indicator */}
          <div className="flex gap-2 mt-4">
            {[1, 2, 3].map(s => (
              <div
                key={s}
                className={`h-2 flex-1 rounded-full ${s <= step ? 'bg-white' : 'bg-white/30'}`}
              />
            ))}
          </div>
        </div>

        <div className="p-6">
          {wizardContent}
        </div>
      </div>
    </div>
  )
}
