import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { loadEnv } from '../../config/env.js'
import { prisma } from '../../shared/database/prisma.js'
import { DomainError } from '../../shared/errors/domain-error.js'
import { gymIdOf } from '../../shared/middleware/gym-context.js'
import { getPrincipal } from '../../shared/middleware/request-context.js'
import { requireAuth } from '../../shared/http.js'

const presignSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']).optional(),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']).optional(),
  sizeBytes: z.number().int().positive().max(15 * 1024 * 1024),
  magicBytes: z.string().regex(/^[0-9a-fA-F]+$/).min(4).max(32),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  purpose: z.enum(['avatar', 'receipt', 'medical']).default('avatar'),
})

const MAGIC: Record<string, string[]> = {
  'image/jpeg': ['ffd8ff'],
  'image/png': ['89504e47'],
  'image/webp': ['52494646'],
  'application/pdf': ['25504446'],
}

const UPLOAD_TTL_MS = 15 * 60 * 1000

function hmac(key: Buffer | string, data: string): string {
  return createHmac('sha256', key).update(data).digest('hex')
}

function signatureMatches(expected: string, received: string): boolean {
  const a = Buffer.from(expected, 'hex')
  const b = Buffer.from(received, 'hex')
  return a.length === b.length && a.length === 32 && timingSafeEqual(a, b)
}

function matchesMagic(buffer: Buffer, mimeType: string): boolean {
  const prefixes = MAGIC[mimeType] ?? []
  if (prefixes.length === 0) return false
  const header = buffer.subarray(0, 16).toString('hex').toLowerCase()
  return prefixes.some((prefix) => header.startsWith(prefix))
}

function presignPut(endpoint: string, bucket: string, region: string, accessKey: string, secretKey: string, key: string, contentType: string): string {
  const url = new URL(`${endpoint}/${bucket}/${key}`)
  const host = url.host
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = createHash('sha256').update('').digest('hex')
  url.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256')
  url.searchParams.set('X-Amz-Credential', `${accessKey}/${dateStamp}/${region}/s3/aws4_request`)
  url.searchParams.set('X-Amz-Date', amzDate)
  url.searchParams.set('X-Amz-Expires', '900')
  url.searchParams.set('X-Amz-SignedHeaders', 'content-type;host')
  url.searchParams.set('X-Amz-Content-Type', contentType)
  const canonicalQuery = [...url.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')
  const canonicalRequest = [
    'PUT',
    `/${bucket}/${key}`,
    canonicalQuery,
    `content-type:${contentType}\nhost:${host}\n`,
    'content-type;host',
    payloadHash,
  ].join('\n')
  const scope = `${dateStamp}/${region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
  const kDate = hmac(`AWS4${secretKey}`, dateStamp)
  const kRegion = hmac(Buffer.from(kDate, 'hex'), region)
  const kService = hmac(Buffer.from(kRegion, 'hex'), 's3')
  const kSigning = hmac(Buffer.from(kService, 'hex'), 'aws4_request')
  const signature = hmac(Buffer.from(kSigning, 'hex'), stringToSign)
  url.searchParams.set('X-Amz-Signature', signature)
  return url.toString()
}

export async function registerStorageRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/uploads/presign', { preHandler: requireAuth }, async (req, reply) => {
    const body = presignSchema.parse(req.body)
    const mimeType = body.mimeType ?? body.contentType
    if (!mimeType) {
      throw new DomainError('VALIDATION_ERROR', 'Se requiere mimeType o contentType', 400)
    }
    const allowed = MAGIC[mimeType] ?? []
    const provided = body.magicBytes.toLowerCase()
    if (!allowed.some((prefix) => provided.startsWith(prefix))) {
      throw new DomainError('VALIDATION_ERROR', 'El contenido del archivo no coincide con el tipo declarado', 415)
    }
    const principal = getPrincipal(req)
    const gymId = gymIdOf(req)
    const rawExtension = body.fileName.split('.').pop()?.toLowerCase() ?? ''
    const extension = /^[a-z0-9]{1,10}$/.test(rawExtension) ? rawExtension : 'bin'
    const objectKey = `${gymId}/${body.purpose}/${randomUUID()}.${extension}`
    const env = loadEnv()
    const sha256 = body.sha256.toLowerCase()

    // La tabla uploads exige un staff_user como autor; las sesiones MEMBER
    // se atribuyen al personal del gimnasio para no romper la FK.
    let uploadedBy = principal.id
    if (principal.role === 'MEMBER') {
      const staff = await prisma.staffUser.findFirst({
        where: { gymId, deletedAt: null },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      })
      if (!staff) throw new DomainError('NO_GYM', 'El gimnasio no tiene personal registrado para la subida', 403)
      uploadedBy = staff.id
    }

    await prisma.upload.create({
      data: {
        gymId,
        uploadedBy,
        objectKey,
        mimeType,
        sizeBytes: body.sizeBytes,
        sha256,
        purpose: body.purpose,
      },
    })

    if (env.STORAGE_DRIVER === 'database') {
      const expires = Date.now() + UPLOAD_TTL_MS
      const signature = hmac(env.CSRF_SECRET, `${objectKey}|${expires}|${sha256}`)
      const uploadUrl = `/api/uploads/store/${encodeURIComponent(objectKey)}?expires=${expires}&signature=${signature}`
      reply.code(201)
      return {
        uploadUrl,
        url: uploadUrl,
        objectKey,
        key: objectKey,
        publicUrl: `/api/uploads/files/${encodeURIComponent(objectKey)}`,
        expiresIn: 900,
        driver: 'database',
      }
    }

    const uploadUrl = presignPut(
      env.S3_ENDPOINT,
      env.S3_BUCKET,
      env.S3_REGION,
      env.S3_ACCESS_KEY,
      env.S3_SECRET_KEY,
      objectKey,
      mimeType,
    )
    reply.code(201)
    return {
      uploadUrl,
      url: uploadUrl,
      objectKey,
      key: objectKey,
      publicUrl: `${env.S3_ENDPOINT}/${env.S3_BUCKET}/${objectKey}`,
      expiresIn: 900,
      driver: 's3',
    }
  })

  // Subida directa para el modo `database`. La URL está firmada con CSRF_SECRET
  // y expira en 15 minutos; no requiere sesión, pero sí el guard CSRF global.
  app.put('/api/uploads/store/:key', { bodyLimit: 15 * 1024 * 1024 }, async (req, reply) => {
    const env = loadEnv()
    if (env.STORAGE_DRIVER !== 'database') {
      throw new DomainError('NOT_FOUND', 'Ruta no disponible', 404)
    }
    const key = (req.params as { key?: string }).key ?? ''
    const { expires, signature } = (req.query ?? {}) as { expires?: string; signature?: string }
    const expiresAt = Number(expires)
    if (!Number.isSafeInteger(expiresAt) || expiresAt < Date.now() || expiresAt > Date.now() + UPLOAD_TTL_MS + 60_000) {
      throw new DomainError('VALIDATION_ERROR', 'La URL de subida expiró', 400)
    }
    const upload = await prisma.upload.findUnique({ where: { objectKey: key } })
    if (!upload) throw new DomainError('NOT_FOUND', 'Subida no encontrada', 404)
    const expected = hmac(env.CSRF_SECRET, `${key}|${expiresAt}|${upload.sha256}`)
    if (typeof signature !== 'string' || !signatureMatches(expected, signature)) {
      throw new DomainError('FORBIDDEN', 'Firma de subida inválida', 403)
    }
    if (!Buffer.isBuffer(req.body)) {
      throw new DomainError('VALIDATION_ERROR', 'Se esperaba el archivo en el cuerpo', 400)
    }
    const buffer = req.body
    if (buffer.length !== upload.sizeBytes || buffer.length > 15 * 1024 * 1024) {
      throw new DomainError('VALIDATION_ERROR', 'El tamaño del archivo no coincide', 413)
    }
    if (createHash('sha256').update(buffer).digest('hex') !== upload.sha256) {
      throw new DomainError('VALIDATION_ERROR', 'El hash del archivo no coincide', 415)
    }
    if (!matchesMagic(buffer, upload.mimeType)) {
      throw new DomainError('VALIDATION_ERROR', 'El contenido del archivo no coincide con el tipo declarado', 415)
    }
    // Reintentos de la misma URL: el contenido ya fue validado y es idéntico,
    // así que devolvemos éxito sin duplicar ni lanzar P2002.
    await prisma.storageObject.upsert({
      where: { key },
      create: {
        key,
        data: buffer,
        mimeType: upload.mimeType,
        sizeBytes: upload.sizeBytes,
        sha256: upload.sha256,
      },
      update: {},
    })
    reply.code(201)
    return { objectKey: key, key, driver: 'database' }
  })

  // Descarga autenticada y aislada por gimnasio activo.
  app.get('/api/uploads/files/:key', { preHandler: requireAuth }, async (req, reply) => {
    const env = loadEnv()
    if (env.STORAGE_DRIVER !== 'database') {
      throw new DomainError('NOT_FOUND', 'Ruta no disponible', 404)
    }
    const key = (req.params as { key?: string }).key ?? ''
    const upload = await prisma.upload.findUnique({ where: { objectKey: key } })
    if (!upload || upload.gymId !== gymIdOf(req)) {
      throw new DomainError('NOT_FOUND', 'Archivo no encontrado', 404)
    }
    const stored = await prisma.storageObject.findUnique({ where: { key } })
    if (!stored) throw new DomainError('NOT_FOUND', 'Archivo no encontrado', 404)
    void getPrincipal(req)
    return reply.type(stored.mimeType).send(stored.data)
  })
}
