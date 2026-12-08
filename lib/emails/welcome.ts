import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { deliverEmail } from './delivery'
import { generateWelcomeEmailHtml,generateWelcomeEmailSubject } from './welcome-email'

export async function sendWelcomeEmails(db:SupabaseClient<Database>,user:{ id:string; email:string; name:string }) {
  const dashboardUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://runplan.fun'}/dashboard`
  const outcomes = await Promise.allSettled([
    deliverEmail(db,{ userId:user.id,type:'welcome',platform:'system',note:'welcome',payload:{
      from:'RunPlan <noreply@runplan.fun>',to:user.email,subject:generateWelcomeEmailSubject(user.name),
      html:generateWelcomeEmailHtml(user.name,dashboardUrl),
    } }),
    deliverEmail(db,{ userId:user.id,type:'signup_notification',platform:'system',note:'signup_notification',payload:{
      from:'RunPlan <noreply@runplan.fun>',to:'smangalick@gmail.com',subject:`New signup: ${user.name || 'Unknown'}`,
      text:`A new user has signed up!\n\nName: ${user.name || 'Not provided'}\nEmail: ${user.email}`,
    } }),
  ])
  for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason
  const welcome = outcomes[0]
  if (welcome.status !== 'fulfilled') throw new Error('Welcome delivery did not finish')
  if (outcomes.some(outcome => outcome.status === 'fulfilled' && outcome.value.status === 'busy'))
    throw new Error('Welcome delivery is already being processed; retry shortly')
  return welcome.value
}
