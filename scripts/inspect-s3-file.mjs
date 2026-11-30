import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const file = process.argv[2]
if (!file) throw new Error('Falta la ruta del archivo')

const text = readFileSync(file, 'utf8')
const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const keys = [
  'S3_ACCESS_KEY',
  'S3_SECRET_KEY',
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_BUCKET',
  'S#_ACCES_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_ENDPOINT_URL_S3',
  'BUCKET_NAME',
]

const lines = text.split(/\r?\n/).filter((line) => line.trim())
console.log(`LINEAS=${lines.length}`)
lines.forEach((line, index) => {
  const mask = [...line].map((char) => (/[A-Z]/.test(char) ? 'A' : /[a-z]/.test(char) ? 'a' : /[0-9]/.test(char) ? '9' : '?')).join('')
  console.log(`LINEA_${index + 1} LEN=${line.length} MASK=${mask}`)
})
for (const key of keys) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = text.match(new RegExp(`^${escaped}\\s*[:=]\\s*(.*)$`, 'im'))
  if (!match) {
    console.log(`${key}=AUSENTE`)
    continue
  }
  const value = match[1].trim()
  const flags = [
    `HTTPS=${value.toLowerCase().startsWith('https://')}`,
    `HTTP=${value.toLowerCase().startsWith('http://')}`,
    `PUNTO=${value.includes('.')}`,
    `HEX=${/^[0-9a-f]+$/i.test(value)}`,
    `ALNUM=${/^[a-z0-9]+$/i.test(value)}`,
  ].join(' ')
  console.log(`${key}=LEN=${value.length} DIGEST=${digest(value)} ${flags}`)
}
