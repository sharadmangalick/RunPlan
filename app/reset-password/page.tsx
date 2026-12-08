import type { Metadata } from 'next'
import Link from 'next/link'
import { createServerClient } from '@/lib/supabase-server'
import ResetPasswordClient from './ResetPasswordClient'

export const dynamic = 'force-dynamic'
export const metadata:Metadata = { title:'Choose a new password | RunPlan',robots:{ index:false,follow:false },referrer:'no-referrer' }

export default async function ResetPasswordPage() {
  const supabase = await createServerClient()
  const { data:{ user },error } = await supabase.auth.getUser()
  if (error || !user) return <main className="min-h-screen flex items-center justify-center p-4">
    <section className="max-w-md bg-white rounded-2xl shadow-lg p-8 space-y-4">
      <h1 className="text-2xl font-bold">Request a new reset link</h1>
      <p>Your password reset session is missing or expired. Open your email link in the browser where you requested it, or request a new link.</p>
      <Link href="/forgot-password" className="font-semibold text-orange-600 hover:underline">Request a reset link</Link>
    </section>
  </main>
  return <ResetPasswordClient />
}
