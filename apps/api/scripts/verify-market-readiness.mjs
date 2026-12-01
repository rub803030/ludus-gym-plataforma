import { createHash, createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

const databaseUrl = process.env.DIRECT_URL || process.env.DATABASE_URL
if (!databaseUrl) throw new Error('Falta DIRECT_URL o DATABASE_URL')
const apiBase = process.env.API_BASE_URL || 'http://127.0.0.1:4000'
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
const failures = []
const created = {
  gymIds: [],
  staffIds: [],
  memberIds: [],
  objectKeys: [],
}

function ok(label, condition, detail = '') {
  console.log(`${condition ? 'OK  ' : 'FAIL'} ${label}${detail ? ` :: ${detail}` : ''}`)
  if (!condition) failures.push(label)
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

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`Falta ${name}`)
  return value
}

function accessToken(input) {
  const now = Math.floor(Date.now() / 1000)
  return signJwt({ ...input, jti: randomUUID(), type: 'access', iat: now, exp: now + 15 * 60 }, required('JWT_ACCESS_SECRET'))
}

function hashPassword(plain) {
  const salt = randomBytes(16)
  const hash = scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 })
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function webHeaders(userId, gymId, role) {
  const token = accessToken({ sub: userId, role, platform: 'web', gymId, activeGymId: gymId })
  const sid = randomUUID()
  const csrf = createHmac('sha256', required('CSRF_SECRET')).update(sid).digest('base64url')
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    Cookie: `ludus_sid=${sid}; ludus_token=${token}`,
    'x-csrf-token': csrf,
  }
}

function mobileHeaders(memberId, gymId) {
  const token = accessToken({ sub: memberId, role: 'MEMBER', platform: 'mobile', gymId, activeGymId: gymId })
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-platform': 'mobile' }
}

async function call(method, path, options = {}) {
  const headers = { ...(options.headers ?? {}) }
  if (options.body !== undefined && !headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  })
  const buffer = Buffer.from(await response.arrayBuffer())
  let data = null
  try {
    data = JSON.parse(buffer.toString('utf8'))
  } catch {
    data = null
  }
  if (!response.ok) {
    const preview = buffer.toString('utf8').replace(/\s+/g, ' ').slice(0, 240)
    console.log(`HTTP_ERR ${method} ${path.split('?')[0]} ${response.status} ${preview}`)
  }
  return { status: response.status, data, buffer }
}

async function expectCode(label, promise, status, code) {
  const result = await promise
  const actual = result.data?.error?.code ?? null
  ok(label, result.status === status && (code === undefined || actual === code), `HTTP=${result.status}${actual ? ` code=${actual}` : ''}`)
  return result
}

// El guard lee la cabecera; el esquema de cobro exige la misma clave en el cuerpo.
function charge(headers, body, idempotencyKey) {
  return call('POST', '/api/payments/charge', {
    headers: { ...headers, 'Idempotency-Key': idempotencyKey },
    body: { ...body, idempotencyKey },
  })
}

function receiptValue(receiptNumber) {
  return Number(String(receiptNumber).split('-').at(-1))
}

// Limpieza por IDs exactos. Se reutiliza al inicio para retirar residuos de
// ejecuciones anteriores y al final para no dejar datos sintéticos en producción.
async function cleanupGymIds(gymIds, objectKeys = []) {
  if (objectKeys.length) {
    await prisma.$executeRawUnsafe('DELETE FROM public.storage_objects WHERE key = ANY($1::text[])', objectKeys)
  }
  if (!gymIds.length) return
  const statements = [
    'DELETE FROM public.audit_logs WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.receipt_counters WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.occupancy_snapshots WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.cash_movements WHERE cash_session_id IN (SELECT id FROM public.cash_sessions WHERE gym_id = ANY($1::uuid[]))',
    'DELETE FROM public.payments WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.cash_sessions WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.uploads WHERE gym_id = ANY($1::uuid[])',
    `DELETE FROM public.access_events WHERE member_id IN (
       SELECT id FROM public.members WHERE gym_id = ANY($1::uuid[])
       UNION SELECT member_id FROM public.gym_memberships WHERE gym_id = ANY($1::uuid[])
     )`,
    `DELETE FROM public.member_sessions WHERE member_id IN (
       SELECT id FROM public.members WHERE gym_id = ANY($1::uuid[])
       UNION SELECT member_id FROM public.gym_memberships WHERE gym_id = ANY($1::uuid[])
     )`,
    `DELETE FROM public.memberships WHERE member_id IN (
       SELECT id FROM public.members WHERE gym_id = ANY($1::uuid[])
       UNION SELECT member_id FROM public.gym_memberships WHERE gym_id = ANY($1::uuid[])
     )`,
    'DELETE FROM public.gym_memberships WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.refresh_tokens WHERE staff_id IN (SELECT id FROM public.staff_users WHERE gym_id = ANY($1::uuid[]))',
    'DELETE FROM public.members WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.staff_users WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.plans WHERE gym_id = ANY($1::uuid[])',
    'DELETE FROM public.gyms WHERE id = ANY($1::uuid[])',
  ]
  for (const sql of statements) await prisma.$executeRawUnsafe(sql, gymIds)
}

try {
  const suffix = randomBytes(5).toString('hex')
  const email = (name) => `qa-${suffix}-${name}@example.test`

  const staleGyms = await prisma.gym.findMany({
    where: {
      OR: [
        { slug: { startsWith: 'qa-aforo-' } },
        { slug: { startsWith: 'qa-cobros-' } },
        { slug: { startsWith: 'qa-aprobacion-' } },
      ],
    },
    select: { id: true },
  })
  if (staleGyms.length) {
    const staleIds = staleGyms.map((gym) => gym.id)
    const staleUploads = await prisma.upload.findMany({
      where: { gymId: { in: staleIds } },
      select: { objectKey: true },
    })
    console.log(`LIMPIEZA_INICIAL=${staleIds.length}`)
    await cleanupGymIds(staleIds, staleUploads.map((upload) => upload.objectKey))
  }

  const [gymA, gymB, gymApproval] = await Promise.all([
    prisma.gym.create({ data: { name: `QA aforo ${suffix}`, slug: `qa-aforo-${suffix}`, status: 'ACTIVE', capacity: 1 } }),
    prisma.gym.create({ data: { name: `QA cobros ${suffix}`, slug: `qa-cobros-${suffix}`, status: 'ACTIVE', capacity: 50 } }),
    prisma.gym.create({ data: { name: `QA aprobacion ${suffix}`, slug: `qa-aprobacion-${suffix}`, status: 'PENDING_VERIFICATION', capacity: 10 } }),
  ])
  created.gymIds.push(gymA.id, gymB.id, gymApproval.id)

  const password = `Qa${suffix}2026!`
  const passwordHash = hashPassword(password)
  const [staffA, ownerB, unverified] = await Promise.all([
    prisma.staffUser.create({ data: {
      gymId: gymA.id, email: email('staff'), passwordHash, fullName: 'QA Owner A', role: 'OWNER', emailVerified: true,
    } }),
    prisma.staffUser.create({ data: {
      gymId: gymB.id, email: email('owner'), passwordHash, fullName: 'QA Owner', role: 'OWNER', emailVerified: true,
    } }),
    prisma.staffUser.create({ data: {
      gymId: gymB.id, email: email('unverified'), passwordHash, fullName: 'QA Sin verificar', role: 'STAFF', emailVerified: false,
    } }),
  ])
  created.staffIds.push(staffA.id, ownerB.id, unverified.id)

  const memberCodes = []
  for (let index = 0; index < 3; index += 1) {
    let code
    do {
      code = `LUD-${String(randomBytes(3).readUIntBE(0, 3) % 1_000_000).padStart(6, '0')}`
    } while (await prisma.member.findFirst({ where: { code } }))
    memberCodes.push(code)
  }
  const [memberA1, memberA2, memberB] = await Promise.all([
    prisma.member.create({ data: { gymId: gymA.id, code: memberCodes[0], firstName: 'QA', lastName: 'A1', email: email('a1'), status: 'ACTIVE', emailVerified: true } }),
    prisma.member.create({ data: { gymId: gymA.id, code: memberCodes[1], firstName: 'QA', lastName: 'A2', email: email('a2'), status: 'ACTIVE', emailVerified: true } }),
    prisma.member.create({ data: { gymId: gymB.id, code: memberCodes[2], firstName: 'QA', lastName: 'B1', email: email('b1'), status: 'ACTIVE', emailVerified: true } }),
  ])
  created.memberIds.push(memberA1.id, memberA2.id, memberB.id)

  await prisma.gymMembership.createMany({ data: [
    { gymId: gymA.id, memberId: memberA1.id },
    { gymId: gymA.id, memberId: memberA2.id },
    { gymId: gymB.id, memberId: memberB.id },
    { gymId: gymA.id, memberId: memberB.id },
  ] })

  const [planA, planB] = await Promise.all([
    prisma.plan.create({ data: { gymId: gymA.id, name: `QA A ${suffix}`, durationDays: 30, priceCents: 20000 } }),
    prisma.plan.create({ data: { gymId: gymB.id, name: `QA B ${suffix}`, durationDays: 30, priceCents: 20000 } }),
  ])
  const endDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  await prisma.membership.createMany({ data: [memberA1, memberA2, memberB].map((member) => ({
    memberId: member.id,
    planId: member.id === memberB.id ? planB.id : planA.id,
    status: 'ACTIVE',
    startDate: new Date(),
    endDate,
  })) })

  await prisma.cashSession.create({ data: { gymId: gymB.id, openedBy: ownerB.id, openingAmountCents: 0 } })

  const webA = webHeaders(staffA.id, gymA.id, 'STAFF')
  const webB = webHeaders(ownerB.id, gymB.id, 'OWNER')
  const mobileA1 = mobileHeaders(memberA1.id, gymA.id)
  const mobileA2 = mobileHeaders(memberA2.id, gymA.id)
  const mobileB = mobileHeaders(memberB.id, gymB.id)

  // F-06: aforo concurrente con dos socios distintos y capacidad=1.
  const qrA1 = await call('POST', '/api/access/qr-token', { headers: mobileA1, body: {} })
  const qrA2 = await call('POST', '/api/access/qr-token', { headers: mobileA2, body: {} })
  ok('F-06 QR de los dos socios emitidos', qrA1.status === 200 && qrA2.status === 200, `HTTP=${qrA1.status}/${qrA2.status}`)
  const [cap1, cap2] = await Promise.all([
    call('POST', '/api/access/verify-qr', { headers: webA, body: { token: qrA1.data?.token, deviceId: `qa-cap-1-${suffix}` } }),
    call('POST', '/api/access/verify-qr', { headers: webA, body: { token: qrA2.data?.token, deviceId: `qa-cap-2-${suffix}` } }),
  ])
  const granted = [cap1, cap2].filter((r) => r.status === 200).length
  const capacityRejected = [cap1, cap2].filter((r) => r.status === 409 && r.data?.error?.code === 'CONFLICT').length
  const grantCount = await prisma.accessEvent.count({ where: {
    gymId: gymA.id, result: { in: ['GRANTED', 'OFFLINE_GRANTED'] },
  } })
  ok('F-06 solo un acceso supera el aforo', granted === 1 && capacityRejected === 1 && grantCount === 1,
    `granted=${granted} rejected=${capacityRejected} eventos=${grantCount}`)

  // F-01/F-05: QR de otro gimnasio y membresía ligada al plan de su gym.
  const qrB = await call('POST', '/api/access/qr-token', { headers: mobileB, body: {} })
  await expectCode('F-01 QR de otro gimnasio', call('POST', '/api/access/verify-qr', {
    headers: webA, body: { token: qrB.data?.token, deviceId: `qa-cross-${suffix}` },
  }), 403, 'CROSS_GYM_PASS')
  const qrBEnA = await call('POST', '/api/access/qr-token', { headers: mobileB, body: { gymId: gymA.id } })
  await expectCode('F-05 membresía solo por plan.gymId', call('POST', '/api/access/verify-qr', {
    headers: webA, body: { token: qrBEnA.data?.token, deviceId: `qa-plan-${suffix}` },
  }), 403, 'MEMBERSHIP_EXPIRED')

  // F-17: sincronización offline positiva y dedupe por bucket.
  const scannedAt = Date.now()
  const offlineBody = { memberId: memberB.id, token: qrB.data?.offlineCredential, scannedAt }
  const off1 = await call('POST', '/api/access/events', { headers: mobileB, body: offlineBody })
  const off2 = await call('POST', '/api/access/events', { headers: mobileB, body: offlineBody })
  const bucket = BigInt(Math.floor(scannedAt / 30_000))
  const offlineCount = await prisma.accessEvent.count({ where: {
    gymId: gymB.id, memberId: memberB.id, qrBucket: bucket, result: 'OFFLINE_GRANTED',
  } })
  ok('F-17 offline positivo con dedupe', off1.status === 200 && off2.status === 200 && offlineCount === 1,
    `HTTP=${off1.status}/${off2.status} filas=${offlineCount}`)

  // F-04/F-14: verificación de correo real y token de un solo uso.
  const verifyToken = randomBytes(32).toString('base64url')
  await prisma.staffUser.update({ where: { id: unverified.id }, data: {
    emailVerified: false, emailVerifiedAt: null, verificationTokenHash: tokenHash(verifyToken),
    verificationExpiresAt: new Date(Date.now() + 30 * 60_000), verificationSentAt: new Date(),
  } })
  await expectCode('F-04 login sin verificar', call('POST', '/api/auth/web/login', {
    body: { email: unverified.email, password, platform: 'web' },
  }), 403, 'EMAIL_NOT_VERIFIED')
  await expectCode('F-14 verificar correo', call('POST', '/api/auth/verify-email', { body: { token: verifyToken } }), 200)
  await expectCode('F-14 token reutilizado', call('POST', '/api/auth/verify-email', { body: { token: verifyToken } }), 400, 'VERIFICATION_TOKEN_INVALID')
  const loginAfter = await call('POST', '/api/auth/web/login', {
    body: { email: unverified.email, password, platform: 'web' },
  })
  ok('F-04 login tras verificar', loginAfter.status === 200, `HTTP=${loginAfter.status}`)

  // F-15: aprobación concurrente de un gimnasio; un solo token válido.
  const approvalToken = randomBytes(32).toString('base64url')
  await prisma.gym.update({ where: { id: gymApproval.id }, data: {
    status: 'PENDING_VERIFICATION', approvalTokenHash: tokenHash(approvalToken),
    approvalExpiresAt: new Date(Date.now() + 30 * 60_000), approvalSentAt: new Date(), approvedAt: null,
  } })
  const [app1, app2] = await Promise.all([
    call('POST', '/api/gyms/approve', { body: { token: approvalToken } }),
    call('POST', '/api/gyms/approve', { body: { token: approvalToken } }),
  ])
  const approvedGym = await prisma.gym.findUnique({ where: { id: gymApproval.id } })
  ok('F-15 solo una aprobación concurrente',
    [app1, app2].filter((r) => r.status === 200).length === 1 &&
    [app1, app2].filter((r) => r.status === 400 && r.data?.error?.code === 'VERIFICATION_TOKEN_INVALID').length === 1 &&
    approvedGym?.status === 'ACTIVE' && Boolean(approvedGym.publicCode),
    `HTTP=${app1.status}/${app2.status}`)

  // F-08/F-09/F-10/F-21: cobros en MXN, rechazo de importe y doble cobro idempotente.
  const chargeBase = {
    memberId: memberB.id, planId: planB.id, amount: 200, currency: 'MXN', method: 'cash',
  }
  await expectCode('F-09 importe distinto del plan', charge(webB, { ...chargeBase, amount: 400 }, `qa-bad-${suffix}`), 400, 'VALIDATION_ERROR')
  await expectCode('F-21 Idempotency-Key corta', charge(webB, chargeBase, 'corta'), 400, 'VALIDATION_ERROR')

  const idemKey = `qa-${suffix}-doble-cobro-01`
  const [pay1, pay2] = await Promise.all([
    charge(webB, chargeBase, idemKey),
    charge(webB, chargeBase, idemKey),
  ])
  const paymentCount = await prisma.payment.count({ where: { gymId: gymB.id, idempotencyKey: idemKey } })
  ok('F-10 doble cobro con misma clave',
    pay1.status === 201 && pay2.status === 201 &&
    pay1.data?.receiptNumber === pay2.data?.receiptNumber && paymentCount === 1,
    `HTTP=${pay1.status}/${pay2.status} filas=${paymentCount}`)

  // F-12: folios concurrentes; la base los serializa sin duplicados.
  const folioRequests = Array.from({ length: 5 }, (_, index) =>
    charge(webB, chargeBase, `qa-${suffix}-folio-${String(index).padStart(2, '0')}`))
  const folioResults = await Promise.all(folioRequests)
  const receipts = folioResults.map((r) => r.data?.receiptNumber).filter(Boolean)
  const values = receipts.map(receiptValue).sort((a, b) => a - b)
  const consecutive = values.length === 5 && values.every((v, i) => i === 0 || v === values[i - 1] + 1)
  ok('F-12 folios concurrentes consecutivos',
    folioResults.every((r) => r.status === 201) && new Set(receipts).size === 5 && consecutive,
    `HTTP=${folioResults.map((r) => r.status).join('/')} folios=${receipts.join(',')}`)

  // F-13: reembolso y aislamiento por gimnasio.
  const refundId = pay1.data?.id
  const refund = await call('POST', `/api/payments/${refundId}/refund`, {
    headers: webB, body: { reason: 'QA de lanzamiento con datos sinteticos' },
  })
  const refunded = await prisma.payment.findUnique({ where: { id: refundId } })
  const refundMovement = await prisma.cashMovement.findFirst({ where: { paymentId: refundId, kind: 'REFUND' } })
  await expectCode('F-13 reembolso de otro gym', call('POST', `/api/payments/${refundId}/refund`, {
    headers: webA, body: { reason: 'QA de lanzamiento con datos sinteticos' },
  }), 404, 'NOT_FOUND')
  ok('F-13 reembolso afecta solo su gym',
    refund.status === 200 && refunded?.status === 'REFUNDED' && refundMovement?.amountCents === -20000,
    `HTTP=${refund.status} status=${refunded?.status}`)

  // F-23: almacenamiento real en base de datos (>1 MiB para cubrir el.bodyLimit).
  const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex')
  const fileBytes = Buffer.concat([pngHeader, Buffer.alloc(1_200_000, 7)])
  const fileSha = createHash('sha256').update(fileBytes).digest('hex')
  const presign = await call('POST', '/api/uploads/presign', {
    headers: mobileB,
    body: {
      fileName: `qa-${suffix}.png`, mimeType: 'image/png', sizeBytes: fileBytes.length,
      magicBytes: fileBytes.subarray(0, 4).toString('hex'), sha256: fileSha, purpose: 'receipt',
    },
  })
  const objectKey = presign.data?.key
  if (objectKey) created.objectKeys.push(objectKey)
  ok('F-23 presign con driver database', presign.status === 201 && presign.data?.driver === 'database',
    `HTTP=${presign.status} driver=${presign.data?.driver ?? '?'}`)
  const storeHeaders = { 'Content-Type': 'image/png', Authorization: mobileB.Authorization, 'x-platform': 'mobile' }
  const store1 = await call('PUT', presign.data?.uploadUrl, { headers: storeHeaders, rawBody: fileBytes })
  const store2 = await call('PUT', presign.data?.uploadUrl, { headers: storeHeaders, rawBody: fileBytes })
  const storedCount = objectKey ? await prisma.storageObject.count({ where: { key: objectKey } }) : 0
  ok('F-23 subida real y reintento idempotente',
    store1.status === 201 && store2.status === 201 && storedCount === 1,
    `HTTP=${store1.status}/${store2.status} filas=${storedCount}`)
  const downloaded = await call('GET', presign.data?.publicUrl, { headers: mobileB })
  const downloadedOther = await call('GET', presign.data?.publicUrl, { headers: mobileA1 })
  ok('F-23 descarga autenticada y aislada',
    downloaded.status === 200 && downloaded.buffer.equals(fileBytes) && downloadedOther.status === 404,
    `HTTP=${downloaded.status}/${downloadedOther.status}`)

  ok('MARKET_QA_OK', failures.length === 0, `escenarios=${failures.length === 0 ? 'todos' : failures.join(' | ')}`)
  if (failures.length) process.exitCode = 1
} finally {
  try {
    await cleanupGymIds(created.gymIds, created.objectKeys)
    console.log(`LIMPIEZA_FINAL=gyms=${created.gymIds.length}`)
  } catch (error) {
    console.log(`LIMPIEZA_FALLIDA=${error instanceof Error ? error.message : 'error'}`)
    process.exitCode = 1
  } finally {
    await prisma.$disconnect()
  }
}
