import { stringFromBase64URL } from '@supabase/ssr'

export function normalizeSessionCookies(cookies:Array<{ name:string; value:string }>): Array<{ name:string; value:string }> {
  let result = cookies.slice()
  const bases = new Set(cookies.filter(cookie => /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name)).map(cookie => cookie.name.replace(/\.\d+$/,'')))
  for (const base of Array.from(bases)) {
    let value = cookies.find(cookie => cookie.name === base)?.value || ''
    if (!value) for (let index = 0; ; index++) {
      const chunk = cookies.find(cookie => cookie.name === `${base}.${index}`)
      if (!chunk) break
      value += chunk.value
    }
    try {
      const session:unknown = JSON.parse(value.startsWith('base64-') ? stringFromBase64URL(value.slice(7)) : value)
      if (!Array.isArray(session)) continue
      if (typeof session[0] !== 'string' || typeof session[1] !== 'string') throw new Error('Invalid legacy session')
      const claims:unknown = JSON.parse(stringFromBase64URL(session[0].split('.')[1] || ''))
      if (!claims || typeof claims !== 'object' || !('sub' in claims) || typeof claims.sub !== 'string' || !('exp' in claims) || typeof claims.exp !== 'number') throw new Error('Invalid legacy claims')
      // This only adapts storage. Server authorization still verifies the token with auth.getUser().
      const converted = JSON.stringify({ access_token:session[0],refresh_token:session[1],provider_token:session[2] ?? null,provider_refresh_token:session[3] ?? null,
        token_type:'bearer',expires_at:claims.exp,expires_in:Math.max(0,claims.exp - Math.floor(Date.now() / 1000)),user:{ ...claims,id:claims.sub } })
      result = result.filter(cookie => cookie.name !== base)
      result.push({ name:base,value:converted })
    } catch {
      console.warn('Could not adapt a legacy session cookie',{ name:base })
    }
  }
  return result
}
