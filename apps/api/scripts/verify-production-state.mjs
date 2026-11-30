import { PrismaClient } from '@prisma/client'

const url = process.env.DIRECT_URL || process.env.DATABASE_URL
if (!url) throw new Error('Falta DIRECT_URL o DATABASE_URL')
const prisma = new PrismaClient({ datasources: { db: { url } } })

try {
  const [state] = await prisma.$queryRawUnsafe(`
    select
      (select count(*) from public.gyms) as gimnasios,
      (select count(*) from public.gyms where status = 'ACTIVE') as gimnasios_activos,
      (select count(*) from public.gym_memberships) as afiliaciones,
      (select count(*) from public.gym_memberships where is_active) as afiliaciones_activas,
      (select count(*) from public.members m
        where not exists (
          select 1 from public.gym_memberships gm where gm.member_id = m.id
        )
      ) as socios_sin_afiliacion,
      (select count(*) from public.staff_users where role = 'ADMIN') as administradores,
      (select count(*) from public.receipt_counters) as contadores,
      (select coalesce(max(last_value), 0) from public.receipt_counters) as ultimo_folio,
      (select count(*) from pg_class where relname = 'audit_logs_default') as particion_default,
      (select count(*) from pg_indexes
        where schemaname = 'public' and indexname = 'ux_access_event_dedupe_tenant') as indice_dedupe,
      (select count(*) from information_schema.columns
        where table_schema = 'public' and table_name = 'gyms' and column_name = 'city') as columna_city,
      (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = 'staff_role' and e.enumlabel = 'ADMIN') as enum_admin,
      (select count(*) from information_schema.tables
        where table_schema = 'public' and table_name = 'storage_objects') as tabla_storage,
      (select count(*) from pg_indexes
        where schemaname = 'public' and indexname = 'ix_storage_objects_created_at') as indice_storage
  `)
  console.log('PRODUCTION_STATE ' + JSON.stringify(state, (_key, value) => typeof value === 'bigint' ? Number(value) : value))
} finally {
  await prisma.$disconnect()
}
