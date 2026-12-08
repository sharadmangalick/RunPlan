import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata:Metadata = {
  title:'Strava integration retired | RunPlan',
  description:'Strava is no longer supported by RunPlan. Existing accounts, saved goals and training history are preserved.',
  robots:{ index:false,follow:true },
  alternates:{ canonical:'https://runplan.fun/integrations/strava' },
}

export default function RetiredStravaPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-6 py-20">
      <div className="mx-auto max-w-2xl rounded-2xl bg-white p-8 shadow-sm">
        <Link href="/" className="font-semibold text-blue-700">RunPlan</Link>
        <h1 className="mb-6 mt-8 text-3xl font-bold text-slate-900">Strava integration has been retired</h1>
        <p className="mb-4 text-slate-700">RunPlan no longer connects to or syncs from Strava. Reconnecting Strava or buying a subscription will not restore this integration.</p>
        <p className="mb-4 text-slate-700">Your RunPlan account, saved goals and training history are unchanged. If Garmin is already connected, it will continue to provide your training data. Otherwise, connect Garmin to resume plans and weekly emails based on current data.</p>
        <p className="mb-8 text-slate-700">Garmin Connect is the supported web integration. We do not currently offer another watch-platform integration as a replacement.</p>
        <div className="flex flex-wrap gap-4">
          <Link href="/dashboard" className="rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white">Manage connections</Link>
          <Link href="/integrations/garmin" className="px-5 py-3 font-semibold text-blue-700">About Garmin Connect</Link>
        </div>
      </div>
    </main>
  )
}
