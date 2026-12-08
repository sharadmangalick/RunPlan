import type { DataFreshness } from '@/lib/data/freshness'
import { DEFAULT_TIME_ZONE,localDate } from '@/lib/dates'

export function generateFreshnessHtml(data:DataFreshness | null,timeZone = DEFAULT_TIME_ZONE):string {
  const date = (day:string | null) => day ? new Intl.DateTimeFormat('en-US',{ month:'short',day:'numeric',timeZone:'UTC' }).format(new Date(`${day}T12:00:00Z`)) : 'not available'
  const warnings:Record<DataFreshness['status'],string> = {
    current:'',
    limited:'Activity history is not fully confirmed.',
    stale:'Recent fitness data is missing; this plan uses older history.',
    processing:'New uploads are still processing; this plan uses imported data only.',
    attention:data?.source?.reconnect_required ? 'Garmin authorization needs attention; some data may be missing.' : 'Some fitness data is unconfirmed; this plan may be incomplete.',
  }
  const warning = data ? warnings[data.status] : 'Data freshness is unavailable; this is not a current recovery assessment.'
  return `<tr><td style="padding:12px 24px;border-bottom:1px solid #dedede;font-size:13px;line-height:1.6;">
    ${data ? `<strong>Your data:</strong> Health: ${date(data.latestDailyDate)} &middot; Latest activity: ${date(data.latestActivityAt ? localDate(new Date(data.latestActivityAt),timeZone) : null)}.<br>` : ''}
    ${warning ? `${warning} ` : ''}<a href="https://www.runplan.fun/dashboard#data-freshness">View sync details</a>
  </td></tr>`
}
