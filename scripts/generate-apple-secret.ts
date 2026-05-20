/**
 * Generate Apple Client Secret JWT for Supabase Apple OAuth
 *
 * Usage:
 *   npx tsx scripts/generate-apple-secret.ts \
 *     --key-id YOUR_KEY_ID \
 *     --team-id YOUR_TEAM_ID \
 *     --services-id YOUR_SERVICES_ID \
 *     --key-file /path/to/AuthKey_XXXXX.p8
 *
 * The generated JWT is valid for 6 months (Apple's maximum).
 * Paste it into Supabase → Authentication → Providers → Apple → Secret Key
 */

import jwt from 'jsonwebtoken'
import fs from 'fs'
import path from 'path'

function parseArgs() {
  const args = process.argv.slice(2)
  const parsed: Record<string, string> = {}
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace('--', '')
    parsed[key] = args[i + 1]
  }
  return parsed
}

const args = parseArgs()

const keyId = args['key-id']
const teamId = args['team-id']
const servicesId = args['services-id']
const keyFile = args['key-file']

if (!keyId || !teamId || !servicesId || !keyFile) {
  console.error(`
Usage:
  npx tsx scripts/generate-apple-secret.ts \\
    --key-id YOUR_KEY_ID \\
    --team-id YOUR_TEAM_ID \\
    --services-id YOUR_SERVICES_ID \\
    --key-file /path/to/AuthKey_XXXXX.p8
`)
  process.exit(1)
}

const privateKey = fs.readFileSync(path.resolve(keyFile), 'utf8')

const now = Math.floor(Date.now() / 1000)
const sixMonths = 15777000 // ~6 months in seconds

const token = jwt.sign({}, privateKey, {
  algorithm: 'ES256',
  expiresIn: sixMonths,
  audience: 'https://appleid.apple.com',
  issuer: teamId,
  subject: servicesId,
  keyid: keyId,
})

console.log('\n✅ Apple Client Secret (valid for 6 months):\n')
console.log(token)
console.log('\n📋 Paste this into Supabase → Auth → Providers → Apple → Secret Key')
console.log(`\n⚠️  Expires: ${new Date((now + sixMonths) * 1000).toISOString().split('T')[0]}`)
console.log('   Set a reminder to regenerate before then!\n')
