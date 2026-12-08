type ProviderFailureCode = 'invalid_pull_token' | 'invalid_request' | 'permission_denied' | 'expired_window'
export class ProviderHttpError extends Error {
  constructor(public readonly provider:string, public readonly status:number, public readonly retryAfterMilliseconds:number | null,public readonly code:ProviderFailureCode | null = null) {
    super(`${provider} API request failed (${status})${retryAfterMilliseconds == null ? '' : `; retry after ${retryAfterMilliseconds}ms`}`)
  }
}

async function garminFailureCode(response:Response):Promise<ProviderFailureCode | null> {
    const reader = response.body?.getReader()
    if (!reader) return null
    let text = '',size = 0
    const decoder = new TextDecoder()
    try {
      while (size < 8192) {
        const { value,done } = await reader.read()
        if (done) break
        text += decoder.decode(value.subarray(0,8192-size),{ stream:true });size += value.length
      }
      if (/InvalidPullTokenException/i.test(text)) return 'invalid_pull_token'
      if (/InvalidRequestException|InvalidParameterException/i.test(text)) return 'invalid_request'
      if (/InsufficientPermissionsException|AccessDeniedException/i.test(text)) return 'permission_denied'
      if (/expired.*upload.*window|upload.*older.*24.*hour/i.test(text)) return 'expired_window'
      return null
    } catch {
      console.warn('Garmin HTTP failure details could not be inspected',{ status:response.status })
      return null
    } finally {
      await reader.cancel().catch(() => { console.warn('Garmin HTTP failure stream could not be closed',{ status:response.status }) })
      reader.releaseLock()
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
    if (attempt === attempts - 1 || ![429,500,502,503,504].includes(response.status) || (delay != null && delay > 5000)) {
      const code = provider === 'Garmin' ? await garminFailureCode(response) : null
      if (provider !== 'Garmin') await response.body?.cancel()
      throw new ProviderHttpError(provider,response.status,delay,code)
    }
    await response.body?.cancel()
    await new Promise(resolve => setTimeout(resolve,Math.max(delay || 0,250 * 2 ** attempt) + Math.random() * 250))
  }
  throw new Error('Provider request exhausted retries')
}
