import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const migrations = [
  '0008_gym_registration.sql',
  '0009_admin_accounts.sql',
  '0010_backfill_gym_memberships.sql',
  '0011_payment_stability.sql',
  '0012_security_hardening.sql',
  '0013_access_events_tenant.sql',
  '0014_storage_objects.sql',
]

function statements(sql) {
  const clean = sql.split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
  const parts = []
  let buffer = ''
  let dollar = false
  for (let i = 0; i < clean.length; i += 1) {
    if (clean.slice(i, i + 2) === '$$') {
      dollar = !dollar
      buffer += '$$'
      i += 1
      continue
    }
    const char = clean[i]
    if (char === ';' && !dollar) {
      if (buffer.trim()) parts.push(buffer.trim())
      buffer = ''
      continue
    }
    buffer += char
  }
  if (buffer.trim()) parts.push(buffer.trim())
  return parts
}

const url = process.env.DIRECT_URL || process.env.DATABASE_URL
if (!url) throw new Error('Falta DIRECT_URL o DATABASE_URL')
const prisma = new PrismaClient({ datasources: { db: { url } } })

try {
  for (const name of migrations) {
    const file = resolve(root, 'infra', 'supabase', 'migrations', name)
    if (!existsSync(file)) throw new Error(`Archivo no encontrado: ${name}`)
    const parts = statements(readFileSync(file, 'utf8'))
    await prisma.$transaction(async (tx) => {
      for (const stmt of parts) await tx.$executeRawUnsafe(stmt)
    })
    console.log('MIGRADO', name, 'sentencias', parts.length)
  }

  const checks = await prisma.$queryRawUnsafe(`
    select
      (select count(*) from public.gym_memberships) as afiliaciones,
      (select count(*) from public.receipt_counters) as contadores,
      (select coalesce(max(last_value), 0) from public.receipt_counters) as ultimo_folio,
      (select count(*) from pg_class where relname = 'audit_logs_default') as particion_default,
      (select count(*) from pg_indexes
        where schemaname = 'public' and indexname = 'ux_access_event_dedupe_tenant') as indice_dedupe,
      (select count(*) from information_schema.columns
        where table_schema = 'public' and table_name = 'gyms' and column_name = 'city') as col_city,
      (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = 'staff_role' and e.enumlabel = 'ADMIN') as enum_admin
  `)
  console.log('VERIFICACION', JSON.stringify(checks[0], (_k, v) => typeof v === 'bigint' ? Number(v) : v))
} finally {
  await prisma.$disconnect()
}
