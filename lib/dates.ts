export const DEFAULT_TIME_ZONE = 'America/Los_Angeles'

export function localDate(instant: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant)
  const part = (type: string) => parts.find(p => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function addCalendarDays(date: string, days: number): string {
  const instant = new Date(`${date}T12:00:00Z`)
  instant.setUTCDate(instant.getUTCDate() + days)
  return instant.toISOString().slice(0, 10)
}

export function calendarWeekStart(date: string): string {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  return addCalendarDays(date, day === 0 ? -6 : 1 - day)
}

export function planWeekStart(now = new Date(), timeZone = DEFAULT_TIME_ZONE, upcomingOnSunday = true): string {
  const today = localDate(now, timeZone)
  const monday = calendarWeekStart(today)
  return upcomingOnSunday && today === addCalendarDays(monday, 6) ? addCalendarDays(monday, 7) : monday
}

export function localClock(now: Date, timeZone = DEFAULT_TIME_ZONE): { date: string; day: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const value = (type: string) => parts.find(p => p.type === type)!.value
  return { date: localDate(now, timeZone), day: value('weekday').toLowerCase(), minutes: Number(value('hour')) * 60 + Number(value('minute')) }
}

export function isEmailDue(day: string, time: string, timeZone: string, now = new Date()): boolean {
  const clock = localClock(now, timeZone)
  const [hours, minutes] = time.split(':').map(Number)
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) throw new Error('Invalid configured email time')
  return clock.day === day && clock.minutes >= hours * 60 + minutes
}
