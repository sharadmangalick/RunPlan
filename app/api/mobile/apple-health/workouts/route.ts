import { NextRequest, NextResponse } from 'next/server'
import { authenticateMobileRequest, isAuthError } from '@/lib/mobile/auth'
import { createAdminClient } from '@/lib/supabase-server'
import { parseAppleUpload, processStoredAppleRow, UploadValidationError } from '@/lib/platforms/apple-health/ingestion'
import type { SupabaseClient } from '@supabase/supabase-js'
export const maxDuration = 300

export async function POST(request: NextRequest) {
  const auth = await authenticateMobileRequest(request)
  if (isAuthError(auth)) return auth
  try {
    const { source, workouts } = await request.json()
    if (source != null && source !== 'apple_health') throw new UploadValidationError('Expected apple_health source')
    const synced_at = new Date().toISOString()
    const rows = parseAppleUpload(workouts,'workout').map(row => ({ ...row,user_id:auth.userId,synced_at,canonical_processed:false,canonical_error:null,canonical_attempts:0,canonical_next_attempt_at:synced_at }))
    const supabase: SupabaseClient = createAdminClient()
    const { error } = await supabase.from('apple_health_workouts').upsert(rows,{ onConflict:'user_id,source_activity_id' })
    if (error) throw new Error(`Durable upload storage failed: ${error.message}`)
    const outcomes = await Promise.allSettled(rows.map(row => processStoredAppleRow(supabase,'workout',row)))
    const failures = outcomes.filter(outcome => outcome.status === 'rejected')
    if (failures.length) {
      console.error('Apple workout canonical ingestion pending',failures)
      return NextResponse.json({ success:false,durably_received:true,canonical_pending:failures.length,error:'Canonical ingestion pending; upload retained for retry' },{ status:503 })
    }
    return NextResponse.json({ success:true,workouts_stored:rows.length })
  } catch (error) {
    console.error('Apple workout upload failed',error)
    return NextResponse.json({ error:error instanceof UploadValidationError ? error.message : 'Failed to store workouts' },{ status:error instanceof UploadValidationError ? 400 : 500 })
  }
}
