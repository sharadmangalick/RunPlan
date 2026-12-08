import { createHmac,timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'

const types = ['email.sent','email.delivered','email.delivery_delayed','email.bounced','email.complained','email.failed','email.suppressed']
export class InvalidEmailWebhook extends Error {}

export async function getEmailTransportHealth(db:SupabaseClient<Database>) {
  const { data,error } = await db.rpc('fitness_email_transport_health')
  if (error) throw new Error(`Failed to verify email transport health: ${error.message}`)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid email transport health')
  const count = (key:string) => {
    const value = data[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid email transport count')
    return value
  }
  return { delivered:count('delivered'),bounced:count('bounced'),complained:count('complained'),failed:count('failed'),delayed:count('delayed'),accepted_unconfirmed:count('accepted_unconfirmed'),suppressed_recipients:count('suppressed_recipients'),unmatched_events:count('unmatched_events') }
}

export function verifyWebhookSignature(body:string,headers:Headers,secret:string,now = Date.now()) {
  const id = headers.get('svix-id'),timestamp = headers.get('svix-timestamp'),signatures = headers.get('svix-signature')
  if (!id || !/^[\w-]{1,128}$/.test(id) || !timestamp || !/^\d+$/.test(timestamp)
    || Math.abs(now / 1000 - Number(timestamp)) > 300 || !signatures || signatures.length > 4096)
    throw new InvalidEmailWebhook('Invalid webhook signature or timestamp')
  if (!/^whsec_[A-Za-z0-9+/]+=*$/.test(secret)) throw new Error('Invalid configured webhook signing secret')
  const key = Buffer.from(secret.slice(6),'base64')
  if (key.length < 16) throw new Error('Invalid configured webhook signing secret')
  const expected = createHmac('sha256',key).update(`${id}.${timestamp}.${body}`).digest()
  const valid = signatures.split(' ').some(signature => {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(signature)) return false
    const supplied = Buffer.from(signature.slice(3),'base64')
    return supplied.length === expected.length && timingSafeEqual(supplied,expected)
  })
  if (!valid) throw new InvalidEmailWebhook('Invalid webhook signature')
  return id
}

export async function recordEmailWebhook(db:SupabaseClient<Database>,body:string,headers:Headers) {
  const { data:secret,error:secretError } = await db.rpc('fitness_webhook_signing_secret')
  if (secretError || !secret) throw new Error('Email webhook verifier is unavailable')
  const id = verifyWebhookSignature(body,headers,secret)
  let event:unknown
  try { event = JSON.parse(body) } catch { throw new InvalidEmailWebhook('Invalid webhook JSON') }
  if (!event || typeof event !== 'object' || !('type' in event) || typeof event.type !== 'string') throw new InvalidEmailWebhook('Invalid email event')
  if (!types.includes(event.type)) return
  if (!('created_at' in event) || typeof event.created_at !== 'string' || !Number.isFinite(Date.parse(event.created_at)) || Date.parse(event.created_at) > Date.now() + 300000
    || !('data' in event) || !event.data || typeof event.data !== 'object') throw new InvalidEmailWebhook('Invalid email event')
  const data = event.data
  if (!('from' in data) || typeof data.from !== 'string') throw new InvalidEmailWebhook('Missing event sender')
  const sender = data.from.match(/<([^<>]+)>\s*$/)?.[1] || data.from
  if (sender.trim().toLowerCase() !== 'noreply@runplan.fun') return
  if (!('email_id' in data) || typeof data.email_id !== 'string' || !/^[\w-]{1,128}$/.test(data.email_id)
    || !('to' in data) || !Array.isArray(data.to) || data.to.length !== 1 || typeof data.to[0] !== 'string'
    || data.to[0].length > 254 || !/^[^\s@<>]+@[^\s@<>]+$/.test(data.to[0])) throw new InvalidEmailWebhook('Invalid event receipt or recipient')
  const { error } = await db.rpc('record_fitness_email_event',{ p_event_id:id,p_provider_id:data.email_id,
    p_recipient:data.to[0],p_type:event.type,p_occurred_at:event.created_at })
  if (error) throw new Error(`Failed to persist email event: ${error.message}`)
}
