import type { DataFreshness } from '@/lib/data/freshness'
import { datasetSyncDescription } from '@/lib/data/freshness'

export function generateFreshnessHtml(data:DataFreshness | null):string {
  const escape = (value:string) => value.replace(/[&<>"']/g,char => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[char]!)
  return `<tr><td style="padding:16px 24px;border-bottom:1px solid #dedede;font-size:13px;line-height:1.6;">
    <strong>Data behind this plan</strong><br>
    ${data ? `${data.message}<br>
    Snapshot checked: ${data.checkedAt} (UTC)<br>
    Latest daily measurements: ${data.latestDailyDate || 'Not available'}<br>
    Latest activity: ${data.latestActivityAt || 'Not available; inactivity alone does not indicate a broken feed'}<br>
    Confirmed activity coverage: ${data.coverage.knownDays}/${data.coverage.totalDays} days (${data.coverage.start} to ${data.coverage.end}). Unconfirmed days are not zero-activity days.
    ${data.source ? `<br>Last upload received: ${data.source.last_delivery_at || 'Not available'}<br>Last import completed: ${data.source.last_ingested_at || 'Not recorded'}<br>Waiting imports: ${data.source.pending}; needing attention: ${data.source.quarantined}` : ''}
    ${(data.sync?.datasets || []).map(row => { const description = datasetSyncDescription(row);return `<br><strong>${description.label}:</strong> ${description.status}. Latest measurement: ${escape(row.latestMeasurement || 'Not available')}. Last successful pull (UTC): ${escape(row.last_success_at || 'Not recorded')}. ${description.history}.` }).join('')}
    ${data.sync?.datasets.length ? '<br>Pull success checks upload-time windows, not complete workout calendar days. Historical repair is bounded to a rolling 35-day upload window.' : ''}`
    : 'Freshness could not be established. Do not treat this as a current recovery assessment.'}
  </td></tr>`
}
