'use client'

import { useEffect,useState } from 'react'
import type { getRecoveryOperations } from '@/lib/data/recovery'
type Operations = Awaited<ReturnType<typeof getRecoveryOperations>>

export default function ReliabilityOperations() {
  const [data,setData] = useState<Operations | null>(null)
  const [error,setError] = useState<string | null>(null)
  const [message,setMessage] = useState<string | null>(null)
  const [busy,setBusy] = useState(false)
  const [reason,setReason] = useState('')
  const [receipts,setReceipts] = useState<Record<string,string>>({})
  async function load() {
    const response = await fetch('/api/admin/reliability',{ cache:'no-store' })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Unable to load recovery operations')
    setData(result)
  }
  useEffect(() => { load().catch(error => setError(error instanceof Error ? error.message : 'Unable to load recovery operations')) },[])
  async function act(action:string,id:string,kind?:string) {
    setError(null);setMessage(null);setBusy(true)
    try {
      const response = await fetch('/api/admin/reliability',{ method:'POST',headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify({ action,id,kind,reason,providerId:receipts[id] }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Recovery failed')
      setMessage(result.message || (result.status === 'verified' ? 'Existing provider receipt verified and recorded. No message was sent.' : `Delivery ${result.status}.`))
      await load()
    } catch (error) { setError(error instanceof Error ? error.message : 'Recovery failed') }
    finally { setBusy(false) }
  }
  const disabled = busy || reason.trim().length < 8 || reason.length > 500
  return <section className="card p-5 space-y-4" aria-label="Reliability operations">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Reliability operations</h2>
      <button className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed" disabled={busy} onClick={() => { setError(null);load().catch(error => setError(error.message)) }}>Refresh status</button></div>
    <p className="text-sm text-gray-600">Queues and timestamps are private. Upload retries require verified routing and run through the normal worker. Older emails can only be reconciled against an exact provider receipt, never blindly resent.</p>
    {error && <p role="alert" className="text-red-700 break-words">{error}</p>}
    {message && <p role="status" className="text-green-700">{message}</p>}
    {!data && !error && <p>Loading verified queue state...</p>}
    {data && <>
      <p className="text-sm">{data.health.summary.overdue_ingestion} overdue imports; {data.health.summary.quarantined_active} owned quarantines; {data.health.unmatched_quarantined} unassigned quarantines (verified reconnect required).</p>
      <h3 className="font-semibold">Independent scheduler clocks</h3>
      <p className="text-sm">{data.scheduler.enabled ? 'Supabase backup and watchdog enabled. Runs over 45 minutes late trigger an incident alert.' : 'Independent scheduler disabled.'}</p>
      <div className="grid sm:grid-cols-2 gap-2">{data.scheduler.components.map(item => <div key={`${item.source}:${item.component}`} className="border rounded-lg p-3 text-sm break-words">
        <p>{item.source} / {item.component}: {item.overdue ? 'OVERDUE' : 'Within monitoring window'}</p>
        <p>Last successful completion: {item.last_succeeded_at || 'Not yet recorded'}</p>
      </div>)}</div>
      <h3 className="font-semibold">Email transport (last 7 days)</h3>
      <p className="text-sm">Provider acceptance is not delivery to the recipient server; server delivery does not prove inbox placement or reading. Bounces and spam complaints suppress subsequent sends to that address.</p>
      <p className="text-sm">Delivered to recipient server: {data.transport.delivered}; delayed: {data.transport.delayed}; bounced: {data.transport.bounced}; complaints: {data.transport.complained}; provider failures: {data.transport.failed}.</p>
      <p className="text-sm">Accepted over an hour ago without confirmed delivery: {data.transport.accepted_unconfirmed}. Suppressed addresses (all time): {data.transport.suppressed_recipients}.</p>
      <p className="text-xs text-gray-500">Tracking begins with this rollout; older messages can have unknown outcomes. Unmatched provider receipts: {data.transport.unmatched_events}.</p>
      <label className="block text-sm">Investigation / recovery reason
        <input className="input-field mt-1 w-full" value={reason} onChange={event => setReason(event.target.value)} minLength={8} maxLength={500} placeholder="What was checked or repaired? Required for the audit log." /></label>
      <h3 className="font-semibold">Source delivery and processing</h3>
      {data.health.sources.map(source => <div key={`${source.user_id}:${source.provider}`} className="border rounded-lg p-3 text-sm break-words">
        <p>{source.provider} / {source.user_id}</p><p>Received: {source.last_delivery_at || 'Not recorded'}; processed: {source.last_ingested_at || 'Not recorded'}</p>
        <p>Waiting: {source.pending}; overdue: {source.overdue}; quarantined: {source.quarantined}</p>
      </div>)}
      <h3 className="font-semibold">Garmin pull checkpoints (latest 50 data types)</h3>
      {(data.syncJobs || []).map(job => <p key={job.id} className="text-xs break-words">{job.started_at} / {job.user_id}: {job.status}; diagnosis: {job.error_code || 'No failure recorded'}</p>)}
      {(data.sync || []).map(row => <div key={`${row.user_id}:${row.dataset}`} className="border rounded-lg p-3 text-sm break-words">
        <p>{row.user_id} / {row.dataset}: {row.pull_status}; last success: {row.last_success_at || 'Not recorded'}</p>
        <p>Pull failures: {row.pull_failures}; reason: {row.pull_error || 'None'}; retry after: {row.next_pull_at}</p>
        <p>Historical repair: {row.reconcile_status}; next upload window: {row.reconcile_cursor || 'Not started'}; failures: {row.reconcile_failures}; reason: {row.reconcile_error || 'None'}</p>
      </div>)}
      <h3 className="font-semibold">Pending emails (oldest 50)</h3>
      {!data.emails.length && <p className="text-sm">No pending email deliveries.</p>}
      {data.emails.map(email => {
        const expired = Date.parse(data.checkedAt) - Date.parse(email.first_attempt_at) >= 23 * 3600000
        return <div key={email.id} className="border rounded-lg p-3 space-y-2 text-sm break-words">
          <p>{email.message_type} / {email.user_id}</p><p>First attempt: {email.first_attempt_at}</p>
          {email.last_error && <p>Last error: {email.last_error}</p>}
          <p>{expired ? 'Outside safe retry window. Provider verification required.' : 'Frozen content and original idempotency key will be reused.'}</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={disabled || expired} className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed" onClick={() => act('retry_email',email.id)}>Retry safely</button>
            <input aria-label={`Provider receipt for ${email.id}`} className="input-field w-full sm:w-auto sm:flex-1 min-w-0" value={receipts[email.id] || ''} maxLength={128}
              onChange={event => setReceipts(previous => ({ ...previous,[email.id]:event.target.value }))} placeholder="Provider email ID (verification does not send)" />
            <button disabled={disabled || !receipts[email.id]} className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed" onClick={() => act('verify_email',email.id)}>Verify receipt</button>
          </div>
        </div>
      })}
      <h3 className="font-semibold">Failed uploads (bounded recent list)</h3>
      {!data.uploads.length && <p className="text-sm">No attributed failed uploads.</p>}
      {data.uploads.map(upload => <div key={`${upload.kind}:${upload.id}`} className="border rounded-lg p-3 text-sm break-words">
        <p>{upload.kind} / {upload.user_id}</p><p>{upload.state}; attempts: {upload.attempts}; received: {upload.received_at}</p>
        {upload.error && <p>Last error: {upload.error}</p>}
        <button disabled={disabled || ['unmatched_identity','unsupported_type'].includes(upload.state)} className="btn-secondary mt-2 disabled:opacity-50 disabled:cursor-not-allowed" onClick={() => act('retry_upload',upload.id,upload.kind)}>Queue repaired upload</button>
      </div>)}
      <h3 className="font-semibold">Recent recovery audit</h3>
      <p className="text-xs text-gray-500">Status checked: {data.checkedAt} (UTC)</p>
      {data.audit.map(entry => <p key={entry.id} className="text-xs break-words">{entry.created_at} / {entry.action} / {entry.status}: {entry.reason}</p>)}
    </>}
  </section>
}
