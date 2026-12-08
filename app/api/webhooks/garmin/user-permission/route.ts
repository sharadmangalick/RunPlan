import { NextResponse } from 'next/server'
import { createGarminWebhookHandler } from '@/lib/platforms/garmin/webhook-receiver'
export async function GET() { return NextResponse.json({ status: 'ok' }) }
export const POST = createGarminWebhookHandler('user_permission')
