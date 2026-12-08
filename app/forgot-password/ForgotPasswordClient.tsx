'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createBrowserClient } from '@/lib/supabase-browser'

export default function ForgotPasswordClient() {
  const [email,setEmail] = useState('')
  const [loading,setLoading] = useState(false)
  const [sent,setSent] = useState(false)
  const [error,setError] = useState<string | null>(null)
  const params = useSearchParams()

  async function submit(event:React.FormEvent) {
    event.preventDefault()
    setError(null);setLoading(true)
    try {
      const { error } = await createBrowserClient().auth.resetPasswordForEmail(email.trim(),{
        redirectTo:`${window.location.origin}/auth/callback?next=/reset-password`,
      })
      if (error) {
        setError(error.status === 429 ? 'Too many requests. Please wait a few minutes before trying again.' : 'We could not request a reset email. Please try again.')
        return
      }
      setSent(true)
    } catch {
      setError('We could not reach the password recovery service. Check your connection and try again.')
    } finally { setLoading(false) }
  }

  return (
    <main className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <section className="max-w-md w-full bg-white rounded-2xl shadow-lg p-8 space-y-6" aria-labelledby="recovery-title">
        <h1 id="recovery-title" className="text-2xl font-bold text-gray-900">Forgot your password?</h1>
        {sent ? <div role="status" className="space-y-3 text-gray-700">
          <p>If an account exists for that email, you will receive a password reset link shortly. Check your spam folder too.</p>
          <p>Open the link in this same browser. Reset links expire and can only be used once.</p>
        </div> : <>
          <p className="text-gray-700">Enter your account email and we will send a link to choose a new password.</p>
          {params.get('error') === 'invalid_link' && <p role="alert" className="text-red-700">That reset link is invalid, expired, already used, or was opened in a different browser. Request a new link below and open it in this browser.</p>}
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-semibold text-gray-700 mb-2">Email address</label>
              <input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} className="input-field" />
            </div>
            {error && <p role="alert" className="text-red-700">{error}</p>}
            <button type="submit" disabled={loading} className="w-full btn-primary disabled:opacity-50">{loading ? 'Sending...' : 'Send reset link'}</button>
          </form>
        </>}
        <p><Link href="/login" className="font-semibold text-orange-600 hover:underline">Back to sign in</Link></p>
      </section>
    </main>
  )
}
