import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { InvalidEmailWebhook,recordEmailWebhook } from '@/lib/emails/events'

export async function POST(request:NextRequest) {
  if (!request.headers.get('svix-signature')) return NextResponse.json({ error:'Signature required' },{ status:401 })
  if (Number(request.headers.get('content-length')) > 65536) return NextResponse.json({ error:'Webhook too large' },{ status:413 })
  try {
    const reader = request.body?.getReader()
    if (!reader) return NextResponse.json({ error:'Webhook body required' },{ status:400 })
    const chunks:Uint8Array[] = [];let length = 0
    while (true) {
      const { value,done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 65536) { await reader.cancel();return NextResponse.json({ error:'Webhook too large' },{ status:413 }) }
      chunks.push(value)
    }
    await recordEmailWebhook(createAdminClient(),Buffer.concat(chunks).toString('utf8'),request.headers)
    return new NextResponse(null,{ status:204 })
  } catch (error) {
    if (error instanceof InvalidEmailWebhook) return NextResponse.json({ error:'Invalid signed webhook' },{ status:400 })
    console.error('Email event persistence unavailable',error instanceof Error ? error.message : 'Unknown failure')
    return NextResponse.json({ error:'Email event persistence unavailable; retry required' },{ status:503 })
  }
}
