import { createBrowserClient as createSSRBrowserClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr'
import { normalizeSessionCookies } from './auth/session-cookies'
import type { Database } from './database.types'

export const createBrowserClient = () => createSSRBrowserClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
  cookies:{
    getAll:() => typeof document === 'undefined' ? [] : normalizeSessionCookies(parseCookieHeader(document.cookie)),
    setAll:values => {
      if (typeof document === 'undefined') throw new Error('Cannot persist browser session cookies on the server')
      values.forEach(({ name,value,options }) => { document.cookie = serializeCookieHeader(name,value,options) })
    },
  },
})
