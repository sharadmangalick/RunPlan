import { NextResponse } from 'next/server'
import { createAdminClient,createServerClient } from '@/lib/supabase-server'
import { generateFirstWeekEmailHtml,generateFirstWeekEmailSubject } from '@/lib/training/first-week-emailer'
import { deliverEmail,resumeEmail,type DeliveryResult } from '@/lib/emails/delivery'
import { syncUserFitnessData } from '@/lib/data/sync'
import { getTrainingContext,MissingTrainingConfigError } from '@/lib/training/context'
import { MissingFitnessSourceError } from '@/lib/data/source-access'
export const maxDuration = 300

function response(result:DeliveryResult) {
  if (result.status === 'suppressed') return NextResponse.json({ success:false,suppressed:true,error:'Email address is suppressed after a delivery failure or spam complaint; no message sent' },{ status:409 })
  return NextResponse.json({ success:result.status !== 'busy',skipped:result.status === 'skipped',messageId:result.messageId,
    ...(result.status === 'busy' ? { error:'Another training email is being delivered; retry shortly' } : {}),
  },{ status:result.status === 'busy' ? 503 : 200 })
}

export async function POST() {
  const { data:{ user },error } = await (await createServerClient()).auth.getUser()
  if (error || !user) return NextResponse.json({ error:'Not authenticated' },{ status:401 })
  try {
    const db = createAdminClient()
    const pending = await resumeEmail(db,user.id,'first_week')
    if (pending) return response(pending)
    const { data:connection,error:connectionError } = await db.from('platform_connections').select('id')
      .eq('user_id',user.id).eq('status','active').eq('platform','garmin').limit(1).maybeSingle()
    if (connectionError) throw new Error(`Failed to check Garmin connection: ${connectionError.message}`)
    if (!connection) return NextResponse.json({ error:'No active platform connection' },{ status:404 })
    await syncUserFitnessData(db,user.id)
    const { profile,config,platformData,analysis,plan,dataFreshness } = await getTrainingContext(db,user.id,{ upcomingOnSunday:false })
    const dashboardUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'}/dashboard`
    return response(await deliverEmail(db,{ userId:user.id,type:'first_week',platform:'garmin',note:'first_week',payload:{
      from:'RunPlan <noreply@runplan.fun>',to:profile.email,subject:generateFirstWeekEmailSubject(profile.name),
      html:generateFirstWeekEmailHtml(profile,config,analysis,plan,platformData,dashboardUrl,'garmin',profile.distance_unit || 'mi',dataFreshness),
    } }))
  } catch (error) {
    console.error('First week email failed',error)
    return NextResponse.json({ error:error instanceof Error ? error.message : 'Failed to send first week email' },{
      status:error instanceof MissingFitnessSourceError ? 409 : error instanceof MissingTrainingConfigError ? 404 : 503,
    })
  }
}
