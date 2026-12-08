'use client'

import { useState } from 'react'
import Link from 'next/link'
import { createBrowserClient } from '@/lib/supabase-browser'

export default function ResetPasswordClient() {
  const [password,setPassword] = useState('')
  const [confirmation,setConfirmation] = useState('')
  const [loading,setLoading] = useState(false)
  const [updated,setUpdated] = useState(false)
  const [error,setError] = useState<string | null>(null)

  async function submit(event:React.FormEvent) {
    event.preventDefault();setError(null)
    if (password !== confirmation) { setError('Passwords do not match.');return }
    if (password.length < 6) { setError('Password must be at least 6 characters.');return }
    setLoading(true)
    try {
      const { error } = await createBrowserClient().auth.updateUser({ password })
      if (error) { setError(error.message);return }
      setPassword('');setConfirmation('');setUpdated(true)
    } catch {
      setError('We could not update your password. Check your connection and try again.')
    } finally { setLoading(false) }
  }

  return <main className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
    <section className="max-w-md w-full bg-white rounded-2xl shadow-lg p-8 space-y-6" aria-labelledby="reset-title">
      <h1 id="reset-title" className="text-2xl font-bold text-gray-900">{updated ? 'Password updated' : 'Choose a new password'}</h1>
      {updated ? <div role="status" className="space-y-4">
        <p>Your new password is saved. Use it the next time you sign in.</p>
        <Link href="/dashboard" className="btn-primary">Continue to your dashboard</Link>
      </div> : <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="password" className="block text-sm font-semibold text-gray-700 mb-2">New password</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={6} required value={password} onChange={event => setPassword(event.target.value)} className="input-field" aria-describedby="password-help" />
          <p id="password-help" className="mt-2 text-sm text-gray-600">Use at least 6 characters.</p>
        </div>
        <div>
          <label htmlFor="confirmation" className="block text-sm font-semibold text-gray-700 mb-2">Confirm new password</label>
          <input id="confirmation" name="confirmation" type="password" autoComplete="new-password" minLength={6} required value={confirmation} onChange={event => setConfirmation(event.target.value)} className="input-field" />
        </div>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button type="submit" disabled={loading} className="w-full btn-primary disabled:opacity-50">{loading ? 'Updating...' : 'Update password'}</button>
        <p><Link href="/forgot-password" className="text-sm font-semibold text-orange-600 hover:underline">Need a new reset link?</Link></p>
      </form>}
    </section>
  </main>
}
