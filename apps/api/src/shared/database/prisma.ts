import { PrismaClient } from '@prisma/client'

/** La URL de producción trae un pool de 3; los cobros concurrentes lo agotan. */
function runtimeDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    url.searchParams.set('connection_limit', '10')
    url.searchParams.set('pool_timeout', '20')
    return url.toString()
  } catch {
    return raw
  }
}

const url = runtimeDatabaseUrl()

export const prisma = new PrismaClient({
  ...(url ? { datasources: { db: { url } } } : {}),
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
})
