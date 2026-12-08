import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { deliverEmail } from '@/lib/emails/delivery'
import { generateNudgeEmailHtml,generateNudgeEmailSubject } from '@/lib/emails/onboarding-nudge'

export async function GET(request:NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  const results = { connect_nudges:0,goals_nudges:0,errors:0,skipped:0 }
  try {
    const db = createAdminClient()
    const now = Date.now()
    const { data:profiles,error } = await db.from('user_profiles').select('id,email,name,onboarding_status,created_at')
      .in('onboarding_status',['not_started','platform_connected'])
      .lt('created_at',new Date(now - 24 * 3600000).toISOString()).gt('created_at',new Date(now - 72 * 3600000).toISOString())
    if (error) throw new Error(`Failed to load onboarding eligibility: ${error.message}`)
    const dashboardUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'}/dashboard`
    for (const profile of profiles || []) {
      try {
        const nudgeType = profile.onboarding_status === 'not_started' ? 'connect_platform' : 'set_goals'
        if (nudgeType === 'set_goals' && now - Date.parse(profile.created_at) < 48 * 3600000) { results.skipped++;continue }
        const result = await deliverEmail(db,{ userId:profile.id,type:`nudge_${nudgeType}`,platform:'system',note:`nudge_${nudgeType}`,payload:{
          from:'RunPlan <noreply@runplan.fun>',to:profile.email,subject:generateNudgeEmailSubject(nudgeType,profile.name),
          html:generateNudgeEmailHtml(nudgeType,profile.name,dashboardUrl),
        } })
        if (result.status === 'sent') results[nudgeType === 'connect_platform' ? 'connect_nudges' : 'goals_nudges']++
        else results.skipped++
      } catch (error) { results.errors++;console.error('Onboarding nudge delivery failed',error) }
    }
    return NextResponse.json({ message:'Onboarding nudge cron complete',...results },{ status:results.errors ? 503 : 200 })
  } catch (error) {
    console.error('Onboarding nudge failed',error)
    return NextResponse.json({ error:'Failed to process onboarding nudges' },{ status:503 })
  }
}
