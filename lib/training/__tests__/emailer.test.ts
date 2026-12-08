import { describe,expect,it } from 'vitest'
import { generateEmailHtml } from '../emailer'
import type { Insight } from '../adaptations'
import { sampleUserProfile,sampleTrainingConfig,sampleAnalysisResults,sampleTrainingPlan,samplePlatformData } from '@/lib/sample-data'

const adjustments:Insight[] = [{ category:'recovery',severity:'warning',message:'Your recent recovery readings reduced this week\'s volume by 10%.',source:'rule_1_rhr_elevated' }]
const render = (insights?:Insight[]) => generateEmailHtml(sampleUserProfile,sampleTrainingConfig,sampleAnalysisResults,
  { ...sampleTrainingPlan,coaching_notes:['Generic coaching note should not appear.'],recovery_recommendations:['Keep this recovery recommendation.'] },
  samplePlatformData,undefined,'garmin','mi',insights)

describe('focused weekly email content',() => {
  it('leads with personalized adjustments directly after the header, before freshness and the plan',() => {
    const html = render(adjustments)
    const headings = [...html.matchAll(/<h[12]\b[^>]*>\s*([^<]+?)\s*<\/h[12]>/g)].map(match=>match[1].trim())
    expect(headings.slice(0,2)).toEqual(['Your Weekly Training Plan','Personalized Adjustments'])
    expect(html.split(adjustments[0].message)).toHaveLength(2)
    expect(html.indexOf(adjustments[0].message)).toBeLessThan(html.indexOf('Your data:'))
    expect(html.indexOf(adjustments[0].message)).toBeLessThan(html.indexOf("This Week's Plan"))
    expect(headings.filter(heading=>heading === 'Personalized Adjustments')).toHaveLength(1)
  })
  it('removes Coach\'s Corner and generic notes without dropping the plan, recovery guidance or freshness link',() => {
    const html = render(adjustments)
    expect(html).not.toContain('Coach\'s Corner')
    expect(html).not.toContain('Generic coaching note should not appear.')
    expect(html).toContain('Keep this recovery recommendation.')
    expect(html).toContain("This Week's Plan")
    expect(html).toContain('View sync details')
  })
  it.each([{ name:'missing',insights:undefined },{ name:'empty',insights:[] }])('omits the adjustments section and generic fallback when insights are $name',({ insights }) => {
    const html = render(insights)
    expect(html).not.toContain('Personalized Adjustments')
    expect(html).not.toContain('Generic coaching note')
    expect(html).toContain("This Week's Plan")
  })
})
