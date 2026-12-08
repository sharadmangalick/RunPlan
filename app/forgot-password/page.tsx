import type { Metadata } from 'next'
import ForgotPasswordClient from './ForgotPasswordClient'

export const dynamic = 'force-dynamic'
export const metadata:Metadata = { title:'Reset your password | RunPlan',robots:{ index:false,follow:false },referrer:'no-referrer' }

export default function ForgotPasswordPage() {
  return <ForgotPasswordClient />
}
