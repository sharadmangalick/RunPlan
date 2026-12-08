import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { buildDeliveryRow, findConnectionByGarminUserId } from './webhook-routing'
import { log } from '@/lib/logging'
import type { SupabaseClient } from '@supabase/supabase-js'

const eventTypes: Record<string, string> = {
  activities: 'activity', dailies: 'daily_summary', sleeps: 'sleep', stressDetails: 'stress',
  healthSnapshot: 'health_snapshot', userMetrics: 'user_metrics', epochs: 'heart_rate',
  deregistrations: 'deregistration', userPermissionsChange: 'user_permission',
}

export function createGarminWebhookHandler(singleType?: string) {
  return async function POST(request: NextRequest) {
    try {
      const payload: unknown = await request.json()
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return NextResponse.json({ error: 'Invalid webhook object' }, { status: 400 })
      }
      const object = payload as Record<string, unknown>
      const entries: Array<{ type: string; payload: Record<string, unknown> }> = []
      if (singleType && typeof object.userId === 'string') {
        entries.push({ type: singleType, payload: object })
      } else {
        for (const [key, values] of Object.entries(object)) {
          if (!Array.isArray(values)) return NextResponse.json({ error: 'Expected event arrays' }, { status: 400 })
          for (const value of values) {
            if (!value || typeof value !== 'object' || typeof value.userId !== 'string') {
              return NextResponse.json({ error: 'Every event requires userId' }, { status: 400 })
            }
            entries.push({ type: eventTypes[key] || key, payload: value })
          }
        }
      }
      if (!entries.length || entries.length > 2000) return NextResponse.json({ error: 'Invalid event count' }, { status: 400 })
      const supabase: SupabaseClient = createAdminClient()
      const routing = new Map<string, Awaited<ReturnType<typeof findConnectionByGarminUserId>>>()
      const rows = []
      for (const entry of entries) {
        const garminUserId = entry.payload.userId as string
        if (!routing.has(garminUserId)) routing.set(garminUserId, await findConnectionByGarminUserId(supabase, garminUserId))
        rows.push(buildDeliveryRow({ connection: routing.get(garminUserId) ?? null, garminUserId, webhookType: entry.type, payload: entry.payload }))
      }
      const { error } = await supabase.from('garmin_webhook_deliveries').insert(rows)
      if (error) throw new Error(`Durable webhook receipt failed: ${error.message}`)
      return NextResponse.json({ success: true, received: rows.length, processing: rows.every(row => row.processed) ? 'ignored' : 'pending' })
    } catch (error) {
      log('error', 'Garmin webhook receipt failed', { error: String(error) })
      return NextResponse.json({ error: 'Webhook was not stored; retry required' }, { status: 500 })
    }
  }
}
