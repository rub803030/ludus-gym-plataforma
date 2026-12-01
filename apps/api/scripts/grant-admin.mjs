/**
 * Otorga (o reotorga) acceso ADMIN global a una cuenta de equipo existente.
 *
 * Uso:
 *   LUDUS_ADMIN_PASSWORD='...' node apps/api/scripts/grant-admin.mjs \
 *     --email rubnlira2@gmail.com
 *
 * La contraseña se lee solo de LUDUS_ADMIN_PASSWORD: nunca se acepta como
 * argumento, se escribe en logs ni se guarda en texto plano.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const KEY_LENGTH = 64
const SALT_LENGTH = 16
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 }

function hashPassword(plain) {
  const salt = randomBytes(SALT_LENGTH)
  const hash = scryptSync(plain, salt, KEY_LENGTH, SCRYPT_PARAMS)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function verifyPassword(plain, stored) {
  const [scheme, saltHex, hashHex] = stored.split('$')
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false
  try {
    const expected = Buffer.from(hashHex, 'hex')
    const actual = scryptSync(plain, Buffer.from(saltHex, 'hex'), expected.length, SCRYPT_PARAMS)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')
for (const file of ['.env', 'apps/api/.env']) {
  const path = resolve(root, file)
  if (!existsSync(path)) continue
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i.exec(line)
    if (!match || process.env[match[1]] !== undefined) continue
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
}

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}

function fail(message) {
  console.error(`ERROR: ${message}`)
  process.exit(1)
}

const email = arg('email')?.toLowerCase()
const password = process.env.LUDUS_ADMIN_PASSWORD

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Debes indicar --email válido')
if (!password || password.length < 8) fail('Debes indicar LUDUS_ADMIN_PASSWORD de al menos 8 caracteres')
if (!process.env.DATABASE_URL) fail('Falta DATABASE_URL en el entorno o en .env')

const passwordHash = hashPassword(password)
const prisma = new PrismaClient()

try {
  const users = await prisma.staffUser.findMany({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
    select: { id: true, email: true, role: true, gymId: true },
    orderBy: { createdAt: 'asc' },
  })
  if (users.length === 0) fail(`No existe una cuenta de equipo con ese correo: ${email}`)

  const updated = await prisma.staffUser.updateMany({
    where: { id: { in: users.map((user) => user.id) } },
    data: {
      passwordHash,
      role: 'ADMIN',
      isActive: true,
      suspendedAt: null,
      deletedAt: null,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  })

  const verify = await prisma.staffUser.findMany({
    where: { id: { in: users.map((user) => user.id) } },
    select: { email: true, role: true, isActive: true, emailVerified: true, passwordHash: true },
  })
  const valid = verify.length === updated.count && verify.every((user) =>
    user.role === 'ADMIN' && user.isActive && user.emailVerified && verifyPassword(password, user.passwordHash),
  )

  console.log(`ADMIN reotorgado: ${email}`)
  console.log(`Registros actualizados: ${updated.count}`)
  console.log(`Verificacion local de credencial: ${valid ? 'OK' : 'FAIL'}`)
  if (!valid) process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
