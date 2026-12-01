import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { DomainError } from '../errors/domain-error.js'
import { verifyAccessToken } from '../jwt.js'

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// Rutas públicas que se crean a sí mismas: no hay sid/CSRF todavía.
// Set exacto para evitar bypass por sufijo (/api/auth/web/login/extra).
const PUBLIC_MUTATIONS = new Set([
  '/api/auth/web/login',
  '/api/auth/mobile/login',
  '/api/auth/verify-email',
  '/api/auth/verify-email/resend',
  '/api/gyms/register',
  '/api/gyms/verify',
  '/api/gyms/approve',
  '/api/members/register',
])
let cachedSecret: string | null = null

/**
 * Secreto CSRF compartido por el guard y el endpoint de login.
 * En producción env.ts exige un valor de 32+ bytes; el aleatorio solo
 * existe para desarrollo y cambia en cada reinicio (nunca se persiste).
 */
export function getCsrfSecret(): string {
  if (cachedSecret) return cachedSecret
  cachedSecret = process.env.CSRF_SECRET || randomBytes(32).toString('hex')
  return cachedSecret
}

export function signCsrf(secret: string, sessionId: string): string {
  return createHmac('sha256', secret).update(sessionId).digest('base64url')
}

export function csrfGuard() {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!MUTATIONS.has(req.method)) return
    if (PUBLIC_MUTATIONS.has(req.url.split('?')[0] ?? '')) return
    // Solo las apps móvil declaradas usan Bearer. Exigimos un access token
    // válido y con claim platform=mobile: añadir el header no basta para
    // evadir CSRF, y un token web tampoco sirve.
    if (req.headers['x-platform'] === 'mobile') {
      const authorization = req.headers.authorization
      if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
        throw new DomainError('FORBIDDEN', 'Se requiere sesión móvil', 403)
      }
      try {
        const claims = verifyAccessToken(authorization.slice(7))
        if (claims.platform !== 'mobile') throw new Error('plataforma inválida')
      } catch {
        throw new DomainError('FORBIDDEN', 'Sesión móvil inválida', 403)
      }
      return
    }
    const token = req.headers['x-csrf-token']
    const sessionId = req.cookies['ludus_sid']
    if (typeof token !== 'string' || !sessionId) {
      throw new DomainError('FORBIDDEN', 'Falta el token CSRF', 403)
    }
    const expected = signCsrf(getCsrfSecret(), sessionId)
    const a = Buffer.from(expected)
    const b = Buffer.from(token)
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new DomainError('FORBIDDEN', 'Token CSRF inválido', 403)
    }
  }
}
