export class ProviderHttpError extends Error {
  constructor(public readonly provider:string, public readonly status:number, public readonly retryAfterMilliseconds:number | null, public readonly authorizationReason:string | null = null) {
    super(`${provider} API request failed (${status})${retryAfterMilliseconds == null ? '' : `; retry after ${retryAfterMilliseconds}ms`}`)
  }
}

export async function providerFetch(provider:string, url:string, options:RequestInit = {}): Promise<Response> {
  const canRetry = ['GET','HEAD'].includes((options.method || 'GET').toUpperCase())
  const attempts = canRetry ? 3 : 1
  for (let attempt = 0; attempt < attempts; attempt++) {
    let response:Response
    try {
      const timeout = AbortSignal.timeout(15000)
      response = await fetch(url,{ ...options,cache:'no-store',signal:options.signal ? AbortSignal.any([options.signal,timeout]) : timeout })
    } catch (error) {
      if (options.signal?.aborted || attempt === attempts - 1) throw error
      await new Promise(resolve => setTimeout(resolve,250 * 2 ** attempt + Math.random() * 250))
      continue
    }
    if (response.ok) return response
    const header = response.headers.get('retry-after')
    const retryAfter = header == null ? null : /^\d+(\.\d+)?$/.test(header)
      ? Number(header) * 1000 : Math.max(0,Date.parse(header) - Date.now())
    const delay = retryAfter != null && Number.isFinite(retryAfter) ? retryAfter : null
    const failure = new ProviderHttpError(provider,response.status,delay)
    if (attempt === attempts - 1 || ![429,500,502,503,504].includes(response.status) || (delay != null && delay > 5000)) {
      if (provider === 'Strava' && [401,403].includes(response.status)) {
        const body = await response.text()
        const field = body.match(/"field"\s*:\s*"(activity:read_permission|activity:read_all_permission|client_id|client_secret|refresh_token|access_token|scope)"/)?.[1]
        const code = body.match(/"code"\s*:\s*"(invalid|missing|expired)"/)?.[1]
        throw new ProviderHttpError(provider,response.status,delay,field && code ? `${field}:${code}` : null)
      }
      await response.body?.cancel()
      throw failure
    }
    await response.body?.cancel()
    await new Promise(resolve => setTimeout(resolve,Math.max(delay || 0,250 * 2 ** attempt) + Math.random() * 250))
  }
  throw new Error('Provider request exhausted retries')
}
