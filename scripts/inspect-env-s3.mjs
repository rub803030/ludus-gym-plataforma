import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'

const files = process.argv.slice(2)
const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16)

for (const file of files) {
  if (!existsSync(file)) continue
  console.log(`ARCHIVO=${file}`)
  const text = readFileSync(file, 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^(S3_[A-Z_]+|AWS_[A-Z_]+|BUCKET_NAME|RESEND_API_KEY|SUPABASE_SERVICE_ROLE_KEY)\s*[:=]\s*(.*)$/i)
    if (!match) continue
    const key = match[1]
    const value = match[2].trim().replace(/^["']|["']$/g, '')
    const flags = [
      `LEN=${value.length}`,
      `DIGEST=${digest(value)}`,
      `HTTPS=${value.toLowerCase().startsWith('https://')}`,
      `PUNTO=${value.includes('.')}`,
      `HEX16=${/^[0-9a-f]{16}$/i.test(value)}`,
    ].join(' ')
    console.log(`  ${key}=${flags}`)
  }
}
