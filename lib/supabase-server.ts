import { createClient } from '@supabase/supabase-js'
import { createServerClient as createSSRClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { normalizeSessionCookies } from './auth/session-cookies'
import type { Database } from './database.types'

export const createServerClient = async () => {
  const store = await cookies()
  return createSSRClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    cookies:{
      getAll:() => normalizeSessionCookies(store.getAll()),
      setAll:values => { values.forEach(({ name,value,options }) => store.set(name,value,options)) },
    },
  })
}

export const createAdminClient = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{
  auth:{ autoRefreshToken:false,persistSession:false },
})
