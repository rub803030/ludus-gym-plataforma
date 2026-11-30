# Despliegue a producción — Ludus GYM

## Arquitectura de despliegue

| Componente | Plataforma recomendada | Notas |
| --- | --- | --- |
| Web | Vercel | https://ludus-gym-plataforma.vercel.app (gratuita, root directory `apps/web`) |
| API | Fly.io | https://ludus-gym-plataforma-api.fly.dev (Dockerfile `infra/docker/Dockerfile.api`, config en `fly.toml`) |
| Base de datos | Supabase (ya configurada) | Pooler para `DATABASE_URL`; conexión directa para `DIRECT_URL` |
| Redis | Store local (1 instancia) | Fly trial no permite add-on de pago; añadir Upstash antes de escalar a varias instancias |
| Almacenamiento | PostgreSQL/Supabase | `STORAGE_DRIVER=database`, tabla `storage_objects`; URLs firmadas por HMAC |
| App Android | Descarga directa | APK firmada en `/apk`; Play Store queda para una publicación futura |

## Variables de entorno de producción

La web llama a `/api/*` en el mismo origen; Next.js redirige a `API_UPSTREAM_URL`.
Así las cookies siguen siendo del mismo sitio aunque la API esté en Fly.io.
La guía completa está en `docs/CONFIGURATION.md`.

Rotar TODOS los secretos de `.env.example`. Nunca reutilizar los valores de desarrollo:

- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `QR_HMAC_SECRET`, `FIELD_ENCRYPTION_KEY`, `CSRF_SECRET`: valores aleatorios de 32+ bytes.
- `DATABASE_URL` / `DIRECT_URL`: cadena de Supabase con contraseña real (usar pooler para `DATABASE_URL` y conexión directa para `DIRECT_URL`).
- `CORS_ORIGIN`: dominio **HTTPS** exacto de la web (URL de Vercel). La API rechaza el arranque si es `localhost` o no usa HTTPS.
- `NODE_ENV=production`.
- `REDIS_URL`: se deja vacío con una sola instancia de Fly (trial sin tarjeta). Para varias instancias, configurar Redis compartido de Upstash.
- `NEXT_PUBLIC_API_URL`: se deja vacío en Vercel (mismo origen).
- `API_UPSTREAM_URL`: URL HTTPS de la API en Fly.io, configurada solo en Vercel.
- `RESEND_API_KEY`, `EMAIL_FROM`, `WEB_APP_URL`, `EMAIL_VERIFICATION_TTL_MINUTES`: secretos/variables de la API en Fly.io para el correo de verificación obligatoria.

## Pasos

1. Desplegar la API desde GitHub Actions (`Deploy API a Fly`, `mode=deploy`). El `release_command` ejecuta `node apps/api/scripts/apply-sql-migrations.mjs`, que aplica `0008`…`0014` de forma idempotente. **No usar** `scripts/apply-all-migrations.py` en BD real: reaplica seeds y sobrescribe verificaciones.
2. Verificar RLS y el estado final con `mode=verify-prod` (`PRODUCTION_STATE`). La migración `0014` crea `storage_objects`; los secretos S3 existentes no se usan con `STORAGE_DRIVER=database`.
3. Crear el primer OWNER:

   ```bash
   node scripts/create-owner.mjs \
     --email owner@tu-gym.com \
     --password 'ContraseñaLarga123!' \
     --name 'Dueño del GYM' \
     --gym-name 'Tu GYM'
   ```

   Para rotar la contraseña de un OWNER existente añade `--force`. El OWNER creado por este script queda marcado como verificado.
4. Configurar los secretos de Resend en Fly (`fly secrets set RESEND_API_KEY=... EMAIL_FROM='...' WEB_APP_URL=...`). Reiniciar la API.
5. Desplegar API y Web.
6. Verificar `/health` en Fly y el login web en Vercel (la respuesta devuelve `csrfToken` y 4 cookies de sesión). Probar también `/verify-email` desde el correo recibido.
7. Publicar la APK firmada en `apps/web/public/downloads/` y verificarla en `/apk` y con SHA-256 (ver `docs/QA.md`). La publicación en Play Console queda documentada en `docs/runbooks/android-release.md` para una fase posterior.

## Checklist de seguridad antes de vender

- [x] RLS verificado en Supabase para todas las tablas (25/25).
- [x] Rate limiting con Redis compartido cuando `REDIS_URL` está presente; store local solo en desarrollo.
- [x] CORS restringido al dominio de producción con validación HTTPS.
- [x] Cookies Secure + HttpOnly + SameSite=Strict en producción.
- [x] CSRF enforcement real en mutaciones web (`onRequest` global; móvil usa Bearer).
- [x] QR rotando cada 30 s con `QR_HMAC_SECRET` de producción.
- [x] Campos médicos cifrados (`medicalNotes`, `allergies`, `conditions`).
- [x] Contraseñas iniciales de socios aleatorias y entregadas una sola vez al staff.
- [x] AAB firmado mediante `LUDUS_RELEASE_*` (ver runbook).
- [x] Secretos rotados y verificados por nombre/digest sin imprimir valores (run `46476967939`).
- [ ] Backups automáticos de Supabase habilitados (**verificar en consola**).
- [x] Verificación de correo obligatoria para STAFF y SOCIOS, con enlace de un solo uso y reenvío limitado.
- [x] Pruebas de RBAC y build en CI en verde.

## Runbooks

- `docs/runbooks/backup-restore.md`
- `docs/runbooks/secret-rotation.md`
- `docs/runbooks/incident-access.md`
- `docs/runbooks/incident-billing.md`
- `docs/runbooks/deploy-rollback.md`
- `docs/runbooks/android-release.md`
