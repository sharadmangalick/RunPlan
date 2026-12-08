import type { DataFreshness } from '@/lib/data/freshness'
import { datasetSyncDescription } from '@/lib/data/freshness'

export default function DataFreshnessCard({ data }:{ data?:DataFreshness }) {
  return <section id="data-freshness" className="card p-5 mb-4" aria-label="Data behind your plan">
    <h3 className="font-semibold text-gray-900">Data behind your plan</h3>
    <p className="text-sm text-gray-700 mt-2">{data?.message || 'Freshness is unavailable. Refresh before relying on this plan as a current recovery assessment.'}</p>
    {data && <>
      <dl className="grid sm:grid-cols-2 gap-3 text-sm mt-4 break-words">
        <div><dt className="text-gray-500">Last upload received (UTC)</dt><dd>{data.source?.last_delivery_at || 'Not recorded'}</dd></div>
        <div><dt className="text-gray-500">Last import completed (UTC)</dt><dd>{data.source?.last_ingested_at || 'Not recorded'}</dd></div>
        <div><dt className="text-gray-500">Latest daily measurements</dt><dd>{data.latestDailyDate || 'Not available'}</dd></div>
        <div><dt className="text-gray-500">Latest activity (UTC)</dt><dd>{data.latestActivityAt || 'Not available; inactivity alone is not a broken feed'}</dd></div>
      </dl>
      {!!data.sync?.datasets.length && <div className="grid sm:grid-cols-3 gap-3 text-sm mt-4">{data.sync.datasets.map(row => {
        const description = datasetSyncDescription(row)
        return <div key={row.dataset} className="border rounded-lg p-3 break-words">
          <h4 className="font-semibold">{description.label}</h4><p>{description.status}</p>
          <p className="text-xs mt-2">Latest measurement: {row.latestMeasurement || 'Not available'}</p>
          <p className="text-xs">Last successful pull (UTC): {row.last_success_at || 'Not recorded'}</p>
          <p className="text-xs">Upload time checked through: {row.upload_checked_through || 'Not confirmed'}</p>
          <p className="text-xs mt-2">{description.history}</p>
          <p className="text-xs">Last historical check (UTC): {row.last_reconciled_at || 'Not recorded'}</p>
        </div>
      })}</div>}
      {!!data.sync?.datasets.length && <p className="text-xs text-gray-600 mt-3">Pulls check upload-time windows, not complete workout calendar days. Automatic repair checks one historical day per data type per pass within a rolling 35-day upload window.</p>}
      <p className="text-xs text-gray-600 mt-4">Confirmed activity coverage: {data.coverage.knownDays}/{data.coverage.totalDays} days ({data.coverage.start} to {data.coverage.end}). Unconfirmed days are not zero-activity days.</p>
      <p className="text-xs text-gray-500 mt-2">Snapshot checked: {data.checkedAt} (UTC). {data.source?.pending || 0} waiting imports; {data.source?.quarantined || 0} needing attention.</p>
      {data.source?.reconnect_required && <a className="text-sm text-primary underline inline-block mt-3" href="/api/connect/garmin">Review Garmin authorization</a>}
    </>}
  </section>
}
