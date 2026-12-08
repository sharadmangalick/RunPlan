export type EmailPayload = { from:string; to:string; subject:string } & (
  { html:string; text?:string } | { text:string; html?:string }
)

export async function verifyEmailReceipt(id:string,payload:EmailPayload,firstAttemptAt:string):Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid provider receipt identifier')
  if (!process.env.RESEND_API_KEY) throw new Error('Email provider is not configured')
  const response = await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}`,{
    method:'GET',cache:'no-store',signal:AbortSignal.timeout(20000),headers:{ authorization:`Bearer ${process.env.RESEND_API_KEY}` },
  })
  if (!response.ok) { await response.body?.cancel();throw new Error(`Provider receipt verification failed (${response.status})`) }
  const receipt:unknown = await response.json()
  if (!receipt || typeof receipt !== 'object' || !('id' in receipt) || receipt.id !== id
    || !('to' in receipt) || !Array.isArray(receipt.to) || receipt.to.length !== 1 || receipt.to[0] !== payload.to
    || !('from' in receipt) || receipt.from !== payload.from || !('subject' in receipt) || receipt.subject !== payload.subject
    || !('created_at' in receipt) || typeof receipt.created_at !== 'string'
    || !Number.isFinite(Date.parse(receipt.created_at)) || Date.parse(receipt.created_at) < Date.parse(firstAttemptAt) - 300000
    || Date.parse(receipt.created_at) > Date.parse(firstAttemptAt) + 23 * 3600000 + 300000
    || Date.parse(receipt.created_at) > Date.now() + 300000
    || payload.html !== undefined && (!('html' in receipt) || receipt.html !== payload.html)
    || payload.text !== undefined && (!('text' in receipt) || receipt.text !== payload.text))
    throw new Error('Provider receipt does not match the frozen delivery; no changes made')
}

export async function sendEmail(payload:EmailPayload,idempotencyKey:string):Promise<string> {
  if (!process.env.RESEND_API_KEY) throw new Error('Email provider is not configured')
  const response = await fetch('https://api.resend.com/emails',{
    method:'POST',cache:'no-store',signal:AbortSignal.timeout(20000),
    headers:{ authorization:`Bearer ${process.env.RESEND_API_KEY}`,'content-type':'application/json','idempotency-key':idempotencyKey },
    body:JSON.stringify(payload),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Email provider rejected delivery (${response.status})`)
  }

  const receipt:unknown = await response.json()
  if (!receipt || typeof receipt !== 'object' || !('id' in receipt) || typeof receipt.id !== 'string' || !receipt.id)
    throw new Error('Email provider returned no delivery receipt')
  return receipt.id
}
