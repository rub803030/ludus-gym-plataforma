import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

const accessKey = process.env.S3_ACCESS_KEY_NEW || ''
const secretKey = process.env.S3_SECRET_KEY_NEW || ''
const bucket = process.env.S3_BUCKET_PROBE || 'ludus-gym'
if (!accessKey || !secretKey) throw new Error('Faltan credenciales S3 para la prueba')

const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const hmac = (key, value) => createHmac('sha256', key).update(value).digest()

const lines = readFileSync('scripts/s3-digest-candidates.txt', 'utf8').split(/\r?\n/)
const candidates = lines
  .filter((line) => line.startsWith('ENDPOINT|'))
  .map((line) => line.slice('ENDPOINT|'.length))
  .filter((endpoint) => endpoint.startsWith('https://'))
const regions = lines
  .filter((line) => line.startsWith('REGION|'))
  .map((line) => line.slice('REGION|'.length))

for (const endpoint of candidates) {
  for (const region of regions) {
    const url = new URL(`${endpoint.replace(/\/$/, '')}/${bucket}`)
    url.searchParams.set('list-type', '2')
    url.searchParams.set('max-keys', '1')
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const shortDate = amzDate.slice(0, 8)
    const scope = `${shortDate}/${region}/s3/aws4_request`
    const payloadHash = sha256('')
    const canonicalQuery = [...url.searchParams.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join('&')
    const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
    const canonicalRequest = `GET\n${url.pathname}\n${canonicalQuery}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalRequest)}`
    const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, shortDate), region), 's3'), 'aws4_request')
    const signature = hmac(signingKey, stringToSign).toString('hex')

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': amzDate,
        },
        signal: AbortSignal.timeout(12000),
      })
      const body = await response.text()
      const ok = response.ok && body.includes('ListBucketResult')
      const code = body.match(/<Code>([^<]+)<\/Code>/)?.[1] || 'SIN_CODIGO'
      console.log(`S3_PROBE ${ok ? 'OK' : 'NO'} HTTP=${response.status} CODIGO=${code} REGION=${region} ENDPOINT=${endpoint}`)
    } catch (error) {
      console.log(`S3_PROBE ERR REGION=${region} ENDPOINT=${endpoint} DETALLE=${error.name}`)
    }
  }
}
