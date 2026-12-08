import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest,NextResponse } from 'next/server'
import type { Database } from '@/lib/database.types'
import { deliverEmail } from '@/lib/emails/delivery'

type Component = 'ingestion' | 'weekly_email' | 'email_recovery' | 'reconciliation' | 'watchdog'
export async function trackScheduledRun(request:NextRequest,db:SupabaseClient<Database>,component:Component,work:()=>Promise<NextResponse>) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  const supplied = request.headers.get('x-fitness-scheduler')
  const source = supplied === 'github' || supplied === 'supabase' ? supplied : 'manual'
  const { data:run,error } = await db.from('fitness_scheduler_runs').insert({ component,source }).select('id').single()
  if (error) throw new Error(`Failed to record scheduler start: ${error.message}`)
  try {
    const result = await work()
    const { error } = await db.from('fitness_scheduler_runs').update({ status:result.ok ? 'succeeded' : 'failed',completed_at:new Date().toISOString() }).eq('id',run.id)
    if (error) throw new Error(`Failed to acknowledge scheduler completion: ${error.message}`)
    return result
  } catch (error) {
    const { error:failureError } = await db.from('fitness_scheduler_runs').update({ status:'failed',completed_at:new Date().toISOString() }).eq('id',run.id)
    if (failureError) console.error('Failed to record scheduler failure',failureError.message)
    throw error
  }
}

export async function getSchedulerHealth(db:SupabaseClient<Database>) {
  const { data,error } = await db.rpc('fitness_scheduler_health_v2')
  if (error) throw new Error(`Scheduler health unavailable: ${error.message}`)
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.enabled !== 'boolean'
    || !Array.isArray(data.components) || !(data.enabled_at === null || typeof data.enabled_at === 'string')) throw new Error('Invalid scheduler health')
  const components = data.components.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.component !== 'string' || typeof item.source !== 'string'
      || typeof item.overdue !== 'boolean' || !(item.last_started_at === null || typeof item.last_started_at === 'string')
      || !(item.last_succeeded_at === null || typeof item.last_succeeded_at === 'string')) throw new Error('Invalid scheduler component health')
    return { component:item.component,source:item.source,overdue:item.overdue,last_started_at:item.last_started_at,last_succeeded_at:item.last_succeeded_at }
  })
  const expected = ['ingestion','weekly_email','email_recovery','reconciliation'].flatMap(component => ['github','supabase'].map(source => `${component}:${source}`))
  if (components.length !== 8 || new Set(components.map(item => `${item.component}:${item.source}`)).size !== 8
    || components.some(item => !expected.includes(`${item.component}:${item.source}`))) throw new Error('Incomplete scheduler health')
  return { enabled:data.enabled,enabled_at:data.enabled_at,components }
}

export async function checkSchedulerWatchdog(db:SupabaseClient<Database>) {
  const health = await getSchedulerHealth(db)
  const overdue = health.components.filter(component => component.overdue)
  const { data:incident,error } = await db.rpc('fitness_scheduler_incident',{ p_unhealthy:health.enabled && overdue.length > 0 })
  if (error) throw new Error(`Failed to persist scheduler incident: ${error.message}`)
  if (incident) {
    const { data:admin,error } = await db.from('user_profiles').select('id,email').eq('email','smangalick@gmail.com').single()
    if (error) throw new Error(`Unable to identify scheduler alert recipient: ${error.message}`)
    const result = await deliverEmail(db,{ userId:admin.id,type:'scheduler_alert',incidentId:incident,platform:'system',payload:{
      from:'RunPlan <noreply@runplan.fun>',to:admin.email,subject:'RunPlan scheduler needs attention',
      text:`No successful run in over 45 minutes for: ${overdue.map(item => `${item.source}/${item.component}`).join(', ')}.\n\nThe Supabase scheduler runs independently of GitHub. Review both clocks and the private reliability dashboard at https://www.runplan.fun/dashboard. This alert does not establish that any weekly email was delivered.`,
    } })
    if (result.status === 'busy' || result.status === 'suppressed') throw new Error(`Scheduler alert ${result.status}; operator attention required`)
  }
  return { enabled:health.enabled,overdue_components:overdue.length,incident_open:!!incident }
}
