import { NextRequest,NextResponse } from 'next/server'
import { createAdminClient,createServerClient } from '@/lib/supabase-server'
import { getRecoveryOperations,recoverEmail,requeueUpload } from '@/lib/data/recovery'

export const maxDuration = 120
async function authorize() {
  const { data:{ user },error } = await (await createServerClient()).auth.getUser()
  if (error || !user) return NextResponse.json({ error:'Unauthorized' },{ status:401 })
  if (user.email !== 'smangalick@gmail.com') return NextResponse.json({ error:'Administrator access required' },{ status:403 })
  return user
}
export async function GET() {
  const user = await authorize()
  if (user instanceof NextResponse) return user
  try { return NextResponse.json(await getRecoveryOperations(createAdminClient()),{ headers:{ 'Cache-Control':'private, no-store' } }) }
  catch (error) {
    console.error('Recovery operations unavailable',error)
    return NextResponse.json({ error:'Unable to verify recovery operations' },{ status:503 })
  }
}
export async function POST(request:NextRequest) {
  const user = await authorize()
  if (user instanceof NextResponse) return user
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error:'Cross-origin recovery is not allowed' },{ status:403 })
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return NextResponse.json({ error:'JSON request required' },{ status:415 })
  let input:unknown
  try { input = await request.json() } catch { return NextResponse.json({ error:'Invalid JSON' },{ status:400 }) }
  if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id)
    || !('reason' in input) || typeof input.reason !== 'string' || input.reason.trim().length < 8 || input.reason.length > 500
    || !('action' in input) || !['retry_upload','retry_email','verify_email'].includes(String(input.action)))
    return NextResponse.json({ error:'A valid target, action and investigation reason (8-500 characters) are required' },{ status:400 })
  try {
    const db = createAdminClient()
    if (input.action === 'retry_upload') {
      if (!('kind' in input) || typeof input.kind !== 'string' || !['garmin','apple_workout','apple_daily'].includes(input.kind))
        return NextResponse.json({ error:'Unsupported upload kind' },{ status:400 })
      await requeueUpload(db,input.kind,input.id,user.id,input.reason.trim())
      return NextResponse.json({ status:'queued',message:'Upload queued for the normal ingestion worker. Processing is not yet confirmed.' })
    }
    let providerId:string | undefined
    if (input.action === 'verify_email') {
      if (!('providerId' in input) || typeof input.providerId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.providerId))
        return NextResponse.json({ error:'A valid provider receipt ID is required' },{ status:400 })
      providerId = input.providerId
    }
    return NextResponse.json(await recoverEmail(db,user.id,input.id,input.reason.trim(),providerId))
  } catch (error) {
    console.error('Recovery action failed',error)
    return NextResponse.json({ error:error instanceof Error ? error.message : 'Recovery failed' },{ status:409 })
  }
}
