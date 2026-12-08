/**
 * HTML Email Sections
 *
 * Generates HTML snippets for prior week recap, plan explanation,
 * and training insights sections.
 */

import type { DistanceUnit } from '../../platforms/interface'
import { displayDistance, distanceLabel, distanceLabelShort, paceLabel } from '../../platforms/interface'
import type { PriorWeekRecap, PlanExplanation } from './week-context'
import type { TrainingInsight } from '../insights'

/**
 * Generate HTML for prior week recap section
 */
export function generatePriorWeekRecapHtml(recap: PriorWeekRecap | null, platform?: 'garmin' | 'apple_health', unit: DistanceUnit = 'mi', deviceName?: string): string {
  if (!recap) {
    return `
      <tr>
        <td style="padding: 24px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8f9fa; border-radius: 8px; overflow: hidden;">
            <tr>
              <td style="padding: 16px; text-align: center;">
                <div style="font-size: 16px; color: #666;">
                  Connect your fitness platform to see your weekly activity recap
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    `
  }

  // Build a per-type breakdown with the volume unit that's most
  // meaningful for that type (miles for run/walk/hike, minutes for
  // bike/swim/strength/other).
  const plural = (n: number, word: string) => `${n} ${word}${n !== 1 ? 's' : ''}`
  const workoutParts: string[] = []
  if (recap.runCount > 0) {
    workoutParts.push(`${plural(recap.runCount, 'run')} (${displayDistance(recap.runMiles, unit)} ${distanceLabelShort(unit)})`)
  }
  if (recap.bikeCount > 0) {
    workoutParts.push(`${plural(recap.bikeCount, 'bike')} (${recap.bikeMinutes} min)`)
  }
  if (recap.strengthCount > 0) {
    workoutParts.push(`${recap.strengthCount} strength (${recap.strengthMinutes} min)`)
  }
  if (recap.walkCount > 0) {
    workoutParts.push(`${plural(recap.walkCount, 'walk')} (${displayDistance(recap.walkMiles, unit)} ${distanceLabelShort(unit)})`)
  }
  if (recap.hikeCount > 0) {
    workoutParts.push(`${plural(recap.hikeCount, 'hike')} (${displayDistance(recap.hikeMiles, unit)} ${distanceLabelShort(unit)})`)
  }
  if (recap.swimCount > 0) {
    workoutParts.push(`${plural(recap.swimCount, 'swim')} (${recap.swimMinutes} min)`)
  }
  if (recap.otherCount > 0) {
    workoutParts.push(`${recap.otherCount} other (${recap.otherMinutes} min)`)
  }
  const workoutSummary = workoutParts.join(' &#183; ')

  // Format active time
  const hours = Math.floor(recap.totalActiveMinutes / 60)
  const minutes = recap.totalActiveMinutes % 60
  const activeTime = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`

  return `
    <tr>
      <td style="padding: 24px 24px 12px 24px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 16px; padding-bottom: 8px; border-bottom: 2px solid #eee;">
          <tr>
            <td>
              <h2 style="color: #333; font-size: 18px; margin: 0;">Last Week's Training</h2>
              <div style="color: #888; font-size: 12px; margin-top: 2px;">${recap.weekRange}</div>
              <div style="color: #888; font-size: 12px; margin-top: 2px;">Synced activities as of ${recap.dataThrough}. Later uploads are not included.</div>
            </td>
            ${platform === 'garmin' ? `
            <td style="text-align: right; vertical-align: middle;">
              <img src="https://www.runplan.fun/garmin-tag-black.png" alt="Garmin" height="14" style="height: 14px; width: auto; opacity: 0.6; vertical-align: middle; margin-right: 4px;" /><span style="color: #999; font-size: 11px;">${deviceName || 'Garmin'}</span>
            </td>
            ` : ''}
          </tr>
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f0f7ff; border-radius: 8px; overflow: hidden;">
          <tr>
            <td style="padding: 16px;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding: 8px 0;">
                    <span style="font-size: 16px;">&#127939;</span>
                    <span style="color: #333; margin-left: 8px;">
                      <strong>${recap.totalWorkouts} workout${recap.totalWorkouts !== 1 ? 's' : ''}</strong>: ${workoutSummary}
                    </span>
                  </td>
                </tr>
                ${recap.longestRun ? `
                <tr>
                  <td style="padding: 8px 0;">
                    <span style="font-size: 16px;">&#128207;</span>
                    <span style="color: #333; margin-left: 8px;">
                      Longest run: <strong>${displayDistance(recap.longestRun.distance, unit)} ${distanceLabel(unit)}</strong> (${recap.longestRun.day})
                    </span>
                  </td>
                </tr>
                ` : ''}
                <tr>
                  <td style="padding: 8px 0;">
                    <span style="font-size: 16px;">&#9201;</span>
                    <span style="color: #333; margin-left: 8px;">
                      <strong>${activeTime}</strong> active time
                    </span>
                  </td>
                </tr>
                ${recap.avgPace ? `
                <tr>
                  <td style="padding: 8px 0;">
                    <span style="font-size: 16px;">&#128168;</span>
                    <span style="color: #333; margin-left: 8px;">
                      Avg pace: <strong>${recap.avgPace}${paceLabel(unit)}</strong>
                    </span>
                  </td>
                </tr>
                ` : ''}
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  `
}

/**
 * Generate HTML for plan explanation section
 */
export function generatePlanExplanationHtml(explanation: PlanExplanation, totalMiles: number, raceName: string, unit: DistanceUnit = 'mi'): string {
  const phaseLabels: Record<string, string> = {
    base: 'Base building',
    build: 'Build phase',
    peak: 'Peak phase',
    taper: 'Taper phase',
    race_week: 'Race week',
    maintenance: 'Maintenance',
    recovery: 'Injury recovery',
  }

  const bullets: string[] = []

  // Phase info
  const phaseLabel = phaseLabels[explanation.phase] || explanation.phase
  if (explanation.weeksToRace !== null && explanation.weeksToRace > 0) {
    bullets.push(`${phaseLabel} - ${explanation.weeksToRace} week${explanation.weeksToRace !== 1 ? 's' : ''} to ${raceName}`)
  } else if (explanation.phase === 'race_week') {
    bullets.push(`${raceName} this week!`)
  } else {
    bullets.push(phaseLabel)
  }

  // Intensity info (only show if not normal)
  if (explanation.intensity !== 'normal') {
    bullets.push(`${explanation.intensityLabel.charAt(0).toUpperCase() + explanation.intensityLabel.slice(1)} intensity setting`)
  }

  // Recovery info
  bullets.push(`Recovery: ${explanation.recoveryMessage}`)

  return `
    <tr>
      <td style="padding: 12px 24px 24px 24px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8f9fa; border-radius: 8px; overflow: hidden; border-left: 4px solid #667eea;">
          <tr>
            <td style="padding: 16px;">
              <div style="font-size: 14px; color: #333; margin-bottom: 8px;">
                <strong>This Week: ${displayDistance(totalMiles, unit, 0)} ${distanceLabel(unit)}</strong>
                <span style="color: #666;"> based on your ${displayDistance(explanation.baseMileage, unit, 0)} ${distanceLabelShort(unit)}/week base</span>
              </div>
              <ul style="margin: 0; padding-left: 20px; color: #555; font-size: 13px;">
                ${bullets.map(b => `<li style="margin-bottom: 4px;">${b}</li>`).join('')}
              </ul>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  `
}

/**
 * Generate HTML for combined Coach's Corner section (insights + coaching notes)
 */
export function generateCoachCornerHtml(insights: TrainingInsight[], coachingNotes: string[]): string {
  const hasInsights = insights && insights.length > 0
  const hasNotes = coachingNotes && coachingNotes.length > 0

  if (!hasInsights && !hasNotes) return ''

  // Only show generic coaching notes as fallback when we have fewer than 2 personalized insights
  const showNotes = hasNotes && (!hasInsights || insights.length < 2)

  const toneColors: Record<string, string> = {
    kudos: '#28a745',
    neutral: '#667eea',
    guidance: '#fd7e14',
    warning: '#dc3545',
  }

  const insightCards = hasInsights ? insights.map(insight => {
    const borderColor = toneColors[insight.tone] || '#667eea'
    return `
      <tr>
        <td style="padding: 8px 0;">
          <table width="100%" cellpadding="0" cellspacing="0" style="border-left: 4px solid ${borderColor}; padding-left: 12px;">
            <tr>
              <td>
                <div style="font-size: 15px; font-weight: 600; color: #333; margin-bottom: 4px;">
                  ${insight.emoji} ${insight.title}
                </div>
                <div style="font-size: 14px; color: #555; line-height: 1.5;">
                  ${insight.message}
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    `
  }).join('') : ''

  const notesHtml = showNotes ? coachingNotes.map(note => `
    <tr>
      <td style="padding: 6px 0;">
        <table width="100%" cellpadding="0" cellspacing="0" style="border-left: 4px solid #667eea; padding-left: 12px;">
          <tr>
            <td>
              <div style="font-size: 14px; color: #444; line-height: 1.5;">
                💬 ${note}
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  `).join('') : ''

  return `
    <tr>
      <td style="padding: 0 24px 24px 24px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background: linear-gradient(135deg, #f8f9ff 0%, #fff5f5 100%); border-radius: 12px; overflow: hidden;">
          <tr>
            <td style="padding: 20px;">
              <div style="font-size: 18px; font-weight: 700; color: #333; margin-bottom: 16px;">
                🏃 Coach's Corner
              </div>
              <table width="100%" cellpadding="0" cellspacing="0">
                ${insightCards}
                ${notesHtml}
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  `
}
