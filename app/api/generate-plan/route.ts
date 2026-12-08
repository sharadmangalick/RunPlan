import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient, createServerClient } from '@/lib/supabase-server'
import { getTrainingContext, MissingTrainingConfigError } from '@/lib/training/context'
import { syncUserFitnessData,FitnessSyncBusyError } from '@/lib/data/sync'
import { MissingFitnessSourceError } from '@/lib/data/source-access'
export const maxDuration = 300

async function respond(request?: NextRequest) {
  const { data:{ user },error } = await (await createServerClient()).auth.getUser()
  if (error || !user) return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  try {
    const supabase = createAdminClient()
    if (request) await syncUserFitnessData(supabase,user.id)
    const context = await getTrainingContext(supabase,user.id,{ force:request ? new URL(request.url).searchParams.get('force') === 'true' : false })
    return NextResponse.json({ plan:context.plan,analysis:context.analysis,cached:context.cached,generatedAt:context.generatedAt,insights:context.insights,
      weekStart:context.weekStart,inputVersion:context.inputVersion,dataFreshness:context.dataFreshness })
  } catch (failure) {
    console.error('Shared plan request failed',failure)
    if (!request && failure instanceof MissingTrainingConfigError) return NextResponse.json({ plan:null,cached:false })
    return NextResponse.json({ error:failure instanceof Error ? failure.message : 'Failed to generate plan' },{ status:failure instanceof FitnessSyncBusyError ? 503 : failure instanceof MissingFitnessSourceError ? 409 : failure instanceof MissingTrainingConfigError ? 400 : 500,
      ...(failure instanceof FitnessSyncBusyError ? { headers:{ 'Retry-After':'5' } } : {}) })
  }
}
export async function POST(request: NextRequest) { return respond(request) }
export async function GET() { return respond() }
