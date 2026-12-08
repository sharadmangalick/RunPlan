import { NextResponse } from 'next/server'
import { createAdminClient,createServerClient } from '@/lib/supabase-server'
import { generateEmailHtml } from '@/lib/training/emailer'
import { getTrainingContext,MissingTrainingConfigError } from '@/lib/training/context'
import { MissingFitnessSourceError } from '@/lib/data/source-access'
import { sampleUserProfile,sampleTrainingConfig,sampleAnalysisResults,sampleTrainingPlan,samplePlatformData } from '@/lib/sample-data'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { data:{ user },error } = await (await createServerClient()).auth.getUser()
    if (error && error.name !== 'AuthSessionMissingError') throw new Error('Unable to verify preview identity')
    if (user) {
      const context = await getTrainingContext(createAdminClient(),user.id)
      const html = generateEmailHtml(context.profile,context.config,context.analysis,context.plan,context.platformData,
        undefined,'garmin',context.profile.distance_unit || 'mi',context.insights,undefined,context.dataFreshness)
      return new NextResponse(html,{ headers:{ 'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-RunPlan-Preview':'personal' } })
    }
    const html = generateEmailHtml(sampleUserProfile,sampleTrainingConfig,sampleAnalysisResults,sampleTrainingPlan,samplePlatformData)
      .replace(/(<body[^>]*>)/,'$1<p style="text-align:center;font-weight:bold;">Sample preview only - not your personal training plan or fitness data.</p>')
    return new NextResponse(html,{ headers:{ 'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-RunPlan-Preview':'sample' } })
  } catch (error) {
    console.error('Email preview failed',error)
    return NextResponse.json({ error:error instanceof Error ? error.message : 'Failed to generate email preview' },{
      status:error instanceof MissingFitnessSourceError || error instanceof MissingTrainingConfigError ? 409 : 503,
    })
  }
}
