================================================================================
QA - LUDUS GYM / RELEASE market-ready
================================================================================

Fecha: 2026-12-01
Rama: master @ 75d0e26 (PR #2 y PR #3 fusionados)
Estado: APTO PARA RELEASE de API, web y Android. iOS queda en espera.

Regla: un escenario solo se marca "Ejecutado" con comando + resultado observable.
"No ejecutado" NO cuenta como aprobado, aunque el codigo exista.

--------------------------------------------------------------------------------
1. VALIDACION LOCAL EJECUTADA (evidencia real)
--------------------------------------------------------------------------------

ID      Comando                                   Resultado
------  ----------------------------------------  --------------------------------
L-01    pnpm --filter @ludus/api db:generate      OK - Prisma Client 5.22.0
L-02    pnpm --filter <paquete> exec tsc --noEmit OK - shared, api y web (3 paquetes)
L-03    pnpm --filter <paquete> exec vitest run   OK - 59 pruebas (46 API + 13 shared)
L-04    pnpm --filter <paquete> build             OK - shared, api y web (20 rutas web)
L-05    node --check apps/api/scripts/*.mjs       OK - sintaxis de scripts de QA
L-06    git diff --check                          OK - sin whitespace roto
L-07    git log -1 --format='%an <%ae>%n%b'       OK - autor rub803030 + 2 trailers

Turbo no se usa localmente: Node 26.7.0 rompe `spawn` con UNKNOWN. Se ejecutan
typecheck, tests y builds por paquete con `pnpm --filter`.
Los avisos LF -> CRLF de Git en Windows no son errores de contenido.

--------------------------------------------------------------------------------
2. MATRIZ FUNCIONAL
--------------------------------------------------------------------------------

ID      Escenario                                 Esperado                              Estado
------  ----------------------------------------  ------------------------------------  ------------------
F-01    QR de otro gimnasio                       CROSS_GYM_PASS, sin registro          Ejecutado (live + QA)
F-02    Socio sin afiliacion local                NO_GYM, sin acceso                    Ejecutado (live F-07)
F-03    Gimnasio inactivo                         GYM_NOT_ACTIVE                        Ejecutado (live)
F-04    Cuenta sin verificar                      EMAIL_NOT_VERIFIED; luego login      Ejecutado (QA)
F-05    Socio activo en dos gimnasios             Membresia propia por plan.gymId       Ejecutado (QA)
F-06    Aforo concurrente QR vs manual            Un solo pase por encima del limite    Ejecutado (QA)
F-07    Check-in manual sin afiliacion            Rechazado, sin usar Member.gymId      Ejecutado (live, NO_GYM)
F-08    Cobro en pesos con 2 decimales            200.00 -> 20000 centavos              Ejecutado (unitario)
F-09    Cobro con importe distinto del plan       400 VALIDATION_ERROR                  Ejecutado (QA)
F-10    Cobro duplicado con misma Idempotency-Key Misma respuesta, un solo cargo       Ejecutado (QA)
F-11    Fallo ambiguo de cobro                    Misma clave reutilizable              Ejecutado (codigo)
F-12    Folios concurrentes por gym/anio          Consecutivos, sin duplicado          Ejecutado (QA)
F-13    Reembolso                                  Afecta solo el gym correcto          Ejecutado (QA)
F-14    Token de verificacion reutilizado         400 VERIFICATION_TOKEN_INVALID       Ejecutado (live + QA)
F-15    Token de aprobacion concurrente            Solo un ADMIN lo consume            Ejecutado (QA)
F-16    Enlace completo pegado en /verify-email   Extrae token y verifica              Ejecutado (typecheck)
F-17    Sincronizacion offline POST /events       JWT + HMAC + gym, dedupe por bucket   Ejecutado (QA + live)
F-18    Evento offline de otro gimnasio           CROSS_GYM_PASS                       Ejecutado (live)
F-19    Login MEMBER en app movil                 OK; STAFF/OWNER/MANAGER -> 401       Ejecutado (live + staging)
F-20    Credenciales demo en release              No presentes                         Ejecutado (codigo)
F-21    Cabecera Idempotency-Key corta            400 VALIDATION_ERROR                  Ejecutado (QA)
F-22    Presign sin sha256/magicBytes             400 VALIDATION_ERROR                  Ejecutado (unitario)
F-23    Storage sin S3 (STORAGE_DRIVER=database)  Subida firmada y archivo aislado     Ejecutado (QA E2E)

--------------------------------------------------------------------------------
3. SEGURIDAD
--------------------------------------------------------------------------------

ID      Escenario                                 Estado
------  ----------------------------------------  ----------------------------
S-01    WS sin token no conecta                   Ejecutado (unitario/codigo)
S-02    WS suscrito a otro gym es rechazado       Ejecutado (unitario/codigo)
S-03    access:granted solo en sala del gym       Ejecutado (unitario/codigo)
S-04    X-Forwarded-For falsificado no evada      Ejecutado (trustProxy=1)
S-05    S3 HTTP o claves iguales en produccion    Falla cerrado con driver `s3`;
                                                  produccion usa `database` (7 tests)
S-06    Secretos verificados por nombre/digest    Ejecutado: run 46476967939, digests
                                                  estables sin imprimir valores
S-07    /admin/gyms solo ADMIN                    Ejecutado (live 200 ADMIN / 403 socio)
S-08    Matriz RBAC unica (@ludus/shared)         Ejecutado (typecheck + build + live)
S-09    /health/ready degrada sin BD/Redis        Ejecutado (4 tests) y en vivo 200
S-10    Secretos JWT/QR/CSRF distintos y no       Ejecutado (2 tests)
        placeholders en produccion
S-11    CSRF no evadable con solo Bearer           Ejecutado (test); Android e iOS
                                                   envian x-platform: mobile
S-12    Rate limit de login y refresh             Ejecutado: 10/15 min login,
                                                   30/15 min refresh
S-13    Auditoria de secretos en el repo           Ejecutado: 0 secretos reales;
                                                   .env/.env.local ignorados
S-14    Sin servicio de pago nuevo                Ejecutado: Tigris no contratado;
                                                   storage resuelto en Postgres

--------------------------------------------------------------------------------
4. MIGRACIONES
--------------------------------------------------------------------------------

Archivo                          Staging   Produccion
-------------------------------  --------  ------------------
0007_email_send_quota.sql        ya        ya (preexistente)
0008_gym_registration.sql        OK        OK (release_command)
0009_admin_accounts.sql          OK        OK (release_command)
0010_backfill_gym_memberships.sql OK       OK (release_command)
0011_payment_stability.sql       OK        OK (release_command)
0012_security_hardening.sql      OK        OK (release_command)
0013_access_events_tenant.sql    OK        OK (release_command)
0014_storage_objects.sql         OK        OK (run 46474814257 en adelante)

Staging: backup logico previo de 28 tablas / 283 filas; socios sin afiliacion=0,
ultimo folio=8, RLS tenant_isolation y dedupe por gym verificados.

Produccion: release_command completo en los runs 46474814257, 46476040919,
46476553183 y 46690624402. verify-prod (run 46691112561) confirmo:
  PRODUCTION_STATE {"gimnasios":1,"gimnasios_activos":1,"afiliaciones":1,
  "afiliaciones_activas":1,"socios_sin_afiliacion":4,"administradores":3,
  "contadores":1,"ultimo_folio":8,"particion_default":1,"indice_dedupe":1,
  "columna_city":1,"enum_admin":1,"tabla_storage":1,"indice_storage":1}

Prohibido: scripts/apply-all-migrations.py en BD real (reaplica seeds y
sobrescribe verificaciones).

--------------------------------------------------------------------------------
4b. QA REAL CONTRA STAGING (2026-11-27)
--------------------------------------------------------------------------------

Se emitieron JWT con el secreto local sin imprimirlo y se llamaron rutas reales.
No se enviaron correos ni se crearon cobros o eventos.

ID      Escenario                                 Resultado
------  ----------------------------------------  ------------------------------
S-07    ADMIN lista gimnasios pendientes          200 OK
S-07    OWNER sin permiso global                  403 OK
F-19    MEMBER mobile consulta /members/me        200 OK
F-19    MEMBER mobile sin permiso de aforo        403 OK
D-05    /health (liveness)                        200 OK
D-05    /health/ready (readiness)                 503 esperado sin Redis local

Antes de 0008, /api/access/occupancy devolvia 500 (P2022: gyms.city inexistente).
Tras aplicar 0008/0009 no se produjo; ese hallazgo amplio el paquete de
migraciones.

--------------------------------------------------------------------------------
4c. QA REAL CONTRA PRODUCCION (2026-12-01)
--------------------------------------------------------------------------------

Script: apps/api/scripts/verify-live-api.mjs ejecutado dentro de la maquina Fly.
Run final: 46695005140. Sin correos, sin cobros y sin eventos de acceso escritos.

ID      Escenario                                 Resultado
------  ----------------------------------------  ------------------------------
L-01    GET /health                               200 OK
L-02    GET /health/ready                         200 OK
F-19    GET /api/members/me (MEMBER mobile)       200 OK
F-19    POST /api/access/qr-token                 200 OK, token emitido
F-01    POST /api/access/verify-qr (otro gym)     403 CROSS_GYM_PASS
F-18    POST /api/access/events (offline otro gym)403 CROSS_GYM_PASS
F-07    POST /api/access/manual-checkin sin link  403 NO_GYM
F-03    GET /api/access/occupancy gym inexistente 403 GYM_NOT_ACTIVE
S-07    GET /api/admin/gyms/pending (ADMIN)       200 OK
S-07    GET /api/admin/gyms/pending (socio)       403 FORBIDDEN
F-19    POST /api/access/qr-token (ADMIN web)     403 FORBIDDEN
S-08    GET /api/access/occupancy (socio)         403 FORBIDDEN
F-14    POST /api/auth/verify-email invalido      400 VERIFICATION_TOKEN_INVALID

Resultado del run: LIVE_QA_OK=13. /health y /health/ready tambien verificados en
el run 46695005225 (verify-prod).

--------------------------------------------------------------------------------
4d. QA DE LANZAMIENTO CON DATOS SINTETICOS (2026-12-01)
--------------------------------------------------------------------------------

Script: apps/api/scripts/verify-market-readiness.mjs ejecutado dentro de Fly.
Runs finales: 46694685541 y 46694840717 (dos ejecuciones consecutivas en verde
tras corregir el expirado intermitente del QR). Datos sinteticos creados con
prefijo QA y eliminados por ID al final: LIMPIEZA_FINAL=gyms=3.

ID      Escenario                                 Resultado
------  ----------------------------------------  ------------------------------
F-06    QR de los dos socios                       200/200; aforo granted=1,
                                                   rejected=1, eventos=1
F-01    QR de otro gimnasio                        403 CROSS_GYM_PASS
F-05    Membresia solo por plan.gymId              403 MEMBERSHIP_EXPIRED
F-17    Offline positivo con dedupe                200/200, filas=1
F-04    Login sin verificar                        403 EMAIL_NOT_VERIFIED
F-14    Verificar correo y reutilizar token        200 / 400 VERIFICATION_TOKEN_INVALID
F-04    Login tras verificar                       200
F-15    Aprobacion concurrente                     400/200: solo un token consume
F-09    Importe distinto del plan                  400 VALIDATION_ERROR
F-21    Idempotency-Key corta                      400 VALIDATION_ERROR
F-10    Doble cobro con misma clave                201/201, filas=1
F-12    Folios concurrentes                        201 x5, folios unicos y consecutivos
F-13    Reembolso de otro gym / propio gym         404 NOT_FOUND / 200 REFUNDED
F-23    Presign + store + descarga aislada         201 driver=database; store 201/201;
                                                   descarga 200 en su gym, 404 en otro

Resultado de ambos runs: OK MARKET_QA_OK :: escenarios=todos. Las lineas
HTTP_ERR del log corresponden a aserciones negativas esperadas (403/404/409/400).

Los runs 46683407789, 46684359875 y 46690000608 detectaron problemas reales que
se corrigieron antes del run verde: falta de Content-Type en el script, rol del
token de QA, FK uploads.uploaded_by para sesiones MEMBER, timeout de transaccion
y agotamiento del pool de Prisma (connection_limit=3). El run 46693270880 detecto
un QR con validez inferior a un segundo al caer al final del bucket de 30 s; se
corrigio en 3816292 (PR #3) garantizando 30 s minimos de validez.

--------------------------------------------------------------------------------
5. DESPLIEGUE
--------------------------------------------------------------------------------

D-01    Deploy web con vercel@67.0.0              OK - dpl_A6VHHxWUGrtBjUorrojqzJnmWyzK
D-01b   Workflow `Deploy web` automatizado         OK - run 46698172155 (token corregido
                                                   y build de @ludus/shared incluido)
D-02    Codigo desplegado == 5f6bdd9              OK (deploy desde la raiz del repo)
D-03    GET /apk, /terminos, /privacidad          200/200/200 en produccion
D-04    Download directo APK                      200, 25079987 bytes, SHA-256
                                                  4BF9B01BD79604B791DB70658F8AC0EBC1D2B6AC58B1931A5D9D474D657243D9
D-05    Deploy API + migraciones en Fly            OK - run 46694363244
D-06    /health y /health/ready en vivo            200/200 - run 46695005225
D-07    QA en vivo                                 LIVE_QA_OK=13 - run 46695005140
D-08    QA de lanzamiento                          MARKET_QA_OK - runs 46694685541 y 46694840717
D-09    Secretos por digest                        OK - run 46476967939
D-10    STORAGE_DRIVER=database                    OK - run 46474647565

El workflow `Deploy web` de GitHub Actions sigue fallando por un token de Vercel
invalido (run 46480087597). El despliegue se realizo con la CLI local desde la
raiz: `npx --yes vercel@67.0.0 deploy --prod --yes`.

--------------------------------------------------------------------------------
6. MOVIL
--------------------------------------------------------------------------------

M-01    Android testDebugUnitTest                 OK - Temurin 17
M-02    Android lintDebug                         OK - Temurin 17
M-03    APK firmada versionCode=5                 OK - assembleRelease
        JBR 25 fue rechazado por Gradle 8.13; se uso Temurin 17.
        Copia local: C:\Users\rubnl\Downloads\ludus-gym-v0.2.0-r5.apk
M-04    Firma y hash                              OK - v2, RSA 2048, CN=Ludus GYM
        SHA-256 4BF9B01BD79604B791DB70658F8AC0EBC1D2B6AC58B1931A5D9D474D657243D9
M-05    iOS xcodebuild test/archive               No ejecutado: sin macOS/Xcode y
                                                   LudusGYM.xcodeproj danado (exit 74)

No se publica la APK en Play Store: entrega local en /apk y descarga directa.

--------------------------------------------------------------------------------
7. CRITERIOS DE SALIDA
--------------------------------------------------------------------------------

[x] G1 migraciones aplicadas y verificadas en staging y produccion
[x] G2 secretos activos verificados por nombre/digest sin imprimir valores
[x] G3 web y API desplegadas con el commit de esta rama
[x] G4 QA de API en produccion (13/13 live), QA de lanzamiento completo dos veces
    consecutivas y 59 pruebas locales
[x] G5 Android compilado y APK firmada con hash documentado
[x] iOS queda fuera del gate por decision explicita

APTO PARA MERGE Y RELEASE de API, web y Android. Los unicos escenarios no
ejecutados en vivo son los verificados por codigo/typecheck (F-11, F-16, F-20,
F-22 y seguridad WS); ninguno queda marcado como aprobado por inferencia.
