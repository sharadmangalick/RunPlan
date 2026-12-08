export type EmailPayload = { from:string; to:string; subject:string } & (
  { html:string; text?:string } | { text:string; html?:string }
)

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
