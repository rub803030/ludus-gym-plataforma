-- Almacenamiento de archivos en la base de datos cuando STORAGE_DRIVER=database.
-- El contenido se guarda como bytea; los metadatos de auditoría viven en uploads.
create table if not exists public.storage_objects (
  key text primary key,
  data bytea not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create index if not exists ix_storage_objects_created_at
  on public.storage_objects (created_at);
