import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

const databaseUrl = process.env.DIRECT_URL || process.env.DATABASE_URL
if (!databaseUrl) throw new Error('Falta DIRECT_URL o DATABASE_URL')
const apiBase = process.env.API_BASE_URL || 'http://127.0.0.1:4000'
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
const failures = []

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`Falta ${name}`)
  return value
}

function base64url(value) {
  return Buffer.from(value).toString('base64url')
}

function signJwt(claims, secret) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64url(JSON.stringify(claims))
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${signature}`
}

function accessToken(input) {
  const now = Math.floor(Date.now() / 1000)
  return signJwt({
    ...input,
    jti: randomUUID(),
    type: 'access',
    iat: now,
    exp: now + 15 * 60,
  }, required('JWT_ACCESS_SECRET'))
}

async function check(label, method, path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers ?? {}) }
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  const code = data?.error?.code ?? null
  const expectedStatus = options.status ?? 200
  const ok = response.status === expectedStatus && (options.code === undefined || code === options.code)
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: HTTP=${response.status}${code ? ` code=${code}` : ''}`)
  if (!ok) failures.push(label)
  return { data, code }
}

try {
  const [gyms, memberships, unlinked, admins] = await Promise.all([
    prisma.$queryRawUnsafe(`select id::text as id from public.gyms
      where status = 'ACTIVE' and deleted_at is null limit 1`),
    prisma.$queryRawUnsafe(`select member_id::text as "memberId", gym_id::text as "gymId"
      from public.gym_memberships
      where is_active and status = 'ACTIVE' and deleted_at is null limit 1`),
    prisma.$queryRawUnsafe(`select id::text as id from public.members m
      where m.deleted_at is null
        and not exists (select 1 from public.gym_memberships gm where gm.member_id = m.id)
      limit 1`),
    prisma.$queryRawUnsafe(`select id::text as id, gym_id::text as "gymId" from public.staff_users
      where role = 'ADMIN' and is_active and deleted_at is null limit 1`),
  ])

  const gym = gyms[0]
  const membership = memberships[0]
  const unlinkedMember = unlinked[0]
  const admin = admins[0]
  if (!gym || !membership || !unlinkedMember || !admin) {
    throw new Error('Faltan datos minimos de produccion para el QA en vivo')
  }

  const memberToken = accessToken({
    sub: membership.memberId,
    role: 'MEMBER',
    platform: 'mobile',
    gymId: membership.gymId,
    activeGymId: membership.gymId,
  })
  const memberHeaders = {
    Authorization: `Bearer ${memberToken}`,
    'x-platform': 'mobile',
  }

  const sessionId = randomUUID()
  const csrf = createHmac('sha256', required('CSRF_SECRET')).update(sessionId).digest('base64url')
  const adminToken = accessToken({
    sub: admin.id,
    role: 'ADMIN',
    platform: 'web',
    gymId: admin.gymId,
    activeGymId: admin.gymId,
  })
  const adminHeaders = {
    Authorization: `Bearer ${adminToken}`,
    Cookie: `ludus_sid=${sessionId}`,
    'x-csrf-token': csrf,
  }

  const fakeGymId = randomUUID()
  const staffFakeToken = accessToken({
    sub: admin.id,
    role: 'STAFF',
    platform: 'web',
    gymId: fakeGymId,
    activeGymId: fakeGymId,
  })

  const bucket = Math.floor(Date.now() / 30_000)
  const exp = (bucket + 1) * 30_000
  const nonce = randomBytes(12).toString('hex')
  const crossSignature = createHmac('sha256', required('QR_HMAC_SECRET'))
    .update(`${membership.memberId}.${fakeGymId}.${bucket}.${exp}.${nonce}`)
    .digest('hex')
  const crossGymQr = base64url(JSON.stringify({
    memberId: membership.memberId,
    gymId: fakeGymId,
    bucket,
    exp,
    nonce,
    signature: crossSignature,
  }))

  const offlineExp = Date.now() + 10 * 60 * 1000
  const offlineNonce = randomBytes(12).toString('hex')
  const offlineSignature = createHmac('sha256', required('QR_HMAC_SECRET'))
    .update(`offline.${membership.memberId}.${fakeGymId}.${offlineExp}.${offlineNonce}`)
    .digest('hex')
  const crossGymOffline = base64url(JSON.stringify({
    memberId: membership.memberId,
    gymId: fakeGymId,
    exp: offlineExp,
    nonce: offlineNonce,
    kind: 'offline',
    signature: offlineSignature,
  }))

  await check('L-01 liveness', 'GET', '/health')
  await check('L-02 readiness', 'GET', '/health/ready')
  await check('F-19 socio mobile /me', 'GET', '/api/members/me', { headers: memberHeaders })
  const qr = await check('F-19 QR solo MEMBER/mobile', 'POST', '/api/access/qr-token', {
    headers: memberHeaders,
    body: {},
  })
  if (!qr.data?.token) failures.push('F-19 QR solo MEMBER/mobile')
  await check('F-01 QR de otro gimnasio', 'POST', '/api/access/verify-qr', {
    headers: adminHeaders,
    body: { token: crossGymQr, deviceId: 'qa-live-cross' },
    status: 403,
    code: 'CROSS_GYM_PASS',
  })
  await check('F-18 evento offline de otro gimnasio', 'POST', '/api/access/events', {
    headers: memberHeaders,
    body: {
      memberId: membership.memberId,
      token: crossGymOffline,
      scannedAt: Date.now(),
    },
    status: 403,
    code: 'CROSS_GYM_PASS',
  })
  await check('F-07 check-in sin afiliacion', 'POST', '/api/access/manual-checkin', {
    headers: adminHeaders,
    body: { memberId: unlinkedMember.id, notes: 'QA live sin afiliacion' },
    status: 403,
    code: 'NO_GYM',
  })
  await check('F-03 gimnasio no activo', 'GET', '/api/access/occupancy', {
    headers: {
      Authorization: `Bearer ${staffFakeToken}`,
      Cookie: `ludus_sid=${sessionId}`,
      'x-csrf-token': csrf,
    },
    status: 403,
    code: 'GYM_NOT_ACTIVE',
  })
  await check('S-07 ADMIN lista gimnasios', 'GET', '/api/admin/gyms/pending', { headers: adminHeaders })
  await check('S-07 socio sin acceso admin', 'GET', '/api/admin/gyms/pending', {
    headers: memberHeaders,
    status: 403,
  })
  await check('F-19 QR denegado a ADMIN web', 'POST', '/api/access/qr-token', {
    headers: adminHeaders,
    body: {},
    status: 403,
  })
  await check('S-08 socio sin permiso de aforo', 'GET', '/api/access/occupancy', {
    headers: memberHeaders,
    status: 403,
  })
  await check('F-14 token de verificacion invalido', 'POST', '/api/auth/verify-email', {
    body: { token: 'token-qa-invalido-1234567890' },
    status: 400,
    code: 'VERIFICATION_TOKEN_INVALID',
  })

  if (failures.length) {
    console.log(`LIVE_QA_FALLIDO=${failures.length}`)
    process.exitCode = 1
  } else {
    console.log('LIVE_QA_OK=13')
  }
} finally {
  await prisma.$disconnect()
}
