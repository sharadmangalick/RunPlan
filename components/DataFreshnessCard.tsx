import type { DataFreshness } from '@/lib/data/freshness'

export default function DataFreshnessCard({ data }:{ data?:DataFreshness }) {
  return <section className="card p-5 mb-4" aria-label="Data behind your plan">
    <h3 className="font-semibold text-gray-900">Data behind your plan</h3>
    <p className="text-sm text-gray-700 mt-2">{data?.message || 'Freshness is unavailable. Refresh before relying on this plan as a current recovery assessment.'}</p>
    {data && <>
      <dl className="grid sm:grid-cols-2 gap-3 text-sm mt-4 break-words">
        <div><dt className="text-gray-500">Last upload received (UTC)</dt><dd>{data.source?.last_delivery_at || 'Not recorded'}</dd></div>
        <div><dt className="text-gray-500">Last import completed (UTC)</dt><dd>{data.source?.last_ingested_at || 'Not recorded'}</dd></div>
        <div><dt className="text-gray-500">Latest daily measurements</dt><dd>{data.latestDailyDate || 'Not available'}</dd></div>
        <div><dt className="text-gray-500">Latest activity (UTC)</dt><dd>{data.latestActivityAt || 'Not available; inactivity alone is not a broken feed'}</dd></div>
      </dl>
      <p className="text-xs text-gray-600 mt-4">Confirmed activity coverage: {data.coverage.knownDays}/{data.coverage.totalDays} days ({data.coverage.start} to {data.coverage.end}). Unconfirmed days are not zero-activity days.</p>
      <p className="text-xs text-gray-500 mt-2">Snapshot checked: {data.checkedAt} (UTC). {data.source?.pending || 0} waiting imports; {data.source?.quarantined || 0} needing attention.</p>
      {data.source?.reconnect_required && <a className="text-sm text-primary underline inline-block mt-3" href="/api/connect/garmin">Review Garmin authorization</a>}
    </>}
  </section>
}
