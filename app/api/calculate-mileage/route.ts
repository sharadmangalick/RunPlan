import { NextResponse } from 'next/server'
import { createAdminClient, createServerClient } from '@/lib/supabase-server'
import { syncUserFitnessData,FitnessSyncBusyError } from '@/lib/data/sync'
import { getCanonicalData } from '@/lib/data'
import { calculateWeeklyMileage } from '@/lib/training/mileage-calculator'
import { DEFAULT_TIME_ZONE } from '@/lib/dates'
export const maxDuration = 300

export async function GET() {
  const { data:{ user },error } = await (await createServerClient()).auth.getUser()
  if (error || !user) return NextResponse.json({ mileage:null,confidence:null,error:'Unauthorized' },{ status:401 })
  try {
    const supabase = createAdminClient()
    await syncUserFitnessData(supabase,user.id)
    const { data:profile,error:profileError } = await supabase.from('user_profiles').select('timezone').eq('id',user.id).single()
    if (profileError) throw new Error(profileError.message)
    const timeZone = (profile as { timezone:string }).timezone || DEFAULT_TIME_ZONE
    const data = await getCanonicalData(supabase,user.id,36,timeZone)
    const summary = calculateWeeklyMileage(data.activities,data.coverage)
    return NextResponse.json({ mileage:summary.weeksAnalyzed ? summary.calculatedMileage : null,confidence:summary.confidence,weeksAnalyzed:summary.weeksAnalyzed,totalRunCount:summary.totalRunCount })
  } catch (failure) {
    console.error('Mileage calculation failed',failure)
    return NextResponse.json({ mileage:null,confidence:null,error:failure instanceof FitnessSyncBusyError ? failure.message : 'Fitness sync or mileage calculation failed' },{
      status:failure instanceof FitnessSyncBusyError ? 503 : 500,...(failure instanceof FitnessSyncBusyError ? { headers:{ 'Retry-After':'5' } } : {}),
    })
  }
}
