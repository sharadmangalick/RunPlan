import type { SupabaseClient } from '@supabase/supabase-js'
import { addCalendarDays, localDate } from '@/lib/dates'

export async function recordSyncCoverage(supabase: SupabaseClient, userId: string, provider: string, since: Date, until: Date, timeZone: string): Promise<void> {
  const rows = completeCoverageDates(since,until,timeZone).map(date => ({ user_id:userId,provider,date }))
  if (!rows.length) return
  const { error } = await supabase.from('fitness_sync_coverage').upsert(rows, { onConflict: 'user_id,provider,date' })
  if (error) throw new Error(`Failed to record complete sync coverage: ${error.message}`)
}

export function completeCoverageDates(since: Date, until: Date, timeZone: string): string[] {
  const dates: string[] = []
  const last = localDate(until, timeZone)
  // Neither edge day is known to have been fetched in full.
  for (let date = addCalendarDays(localDate(since, timeZone), 1); date < last; date = addCalendarDays(date, 1)) {
    dates.push(date)
  }
  return dates
}
