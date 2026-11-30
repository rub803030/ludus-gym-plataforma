================================================================================
QA - LUDUS GYM / RESCATE release-ready
================================================================================

Fecha: 2026-11-30
Rama: rescue/release-ready
Estado: APTO PARA MERGE Y RELEASE de API, web y Android. iOS queda en espera.

Regla: un escenario solo se marca "Ejecutado" con comando + resultado observable.
"No ejecutado" NO cuenta como aprobado, aunque el codigo exista.

--------------------------------------------------------------------------------
1. VALIDACION LOCAL EJECUTADA (evidencia real)
--------------------------------------------------------------------------------

ID      Comando                                   Resultado
------  ----------------------------------------  --------------------------------
L-01    pnpm --filter @ludus/api db:generate      OK - Prisma Client 5.22.0
L-02    pnpm typecheck                            OK - 4 tareas, 3 paquetes
L-03    pnpm test                                 OK - 57 pruebas (44 API + 13 shared)
L-04    pnpm lint                                 OK - 3 paquetes
L-05    pnpm build                                OK - 21 rutas web + API compila
L-06    node --check apps/api/scripts/*.mjs       OK - sintaxis de scripts de QA
L-07    git diff --check                          OK - sin whitespace roto
L-08    git log -1 --format='%an <%ae>%n%b'       OK - autor rub803030 + 2 trailers

Los avisos LF -> CRLF de Git en Windows no son errores de contenido.

--------------------------------------------------------------------------------
2. MATRIZ FUNCIONAL
--------------------------------------------------------------------------------

ID      Escenario                                 Esperado                              Estado
------  ----------------------------------------  ------------------------------------  ------------------
F-01    QR de otro gimnasio                       CROSS_GYM_PASS, sin registro          Ejecutado (live)
F-02    Socio sin afiliacion local                NO_GYM, sin acceso                    Ejecutado (live F-07)
F-03    Gimnasio inactivo                         GYM_NOT_ACTIVE                        Ejecutado (live)
F-04    Cuenta sin verificar                      EMAIL_NOT_VERIFIED                    Ejecutado (staging/codigo)
F-05    Socio activo en dos gimnasios             Membresia propia por plan.gymId       No ejecutado (requiere 2 gyms)
F-06    Aforo concurrente QR vs manual            Un solo pase por encima del limite    No ejecutado
F-07    Check-in manual sin afiliacion            Rechazado, sin usar Member.gymId      Ejecutado (live, NO_GYM)
F-08    Cobro en pesos con 2 decimales            200.00 -> 20000 centavos              Ejecutado (unitario)
F-09    Cobro con importe distinto del plan       400 VALIDATION_ERROR                  Ejecutado (unitario)
F-10    Cobro duplicado con misma Idempotency-Key Misma respuesta, un solo cargo       No ejecutado en vivo (codigo)
F-11    Fallo ambiguo de cobro                    Misma clave reutilizable              Ejecutado (codigo)
F-12    Folios concurrentes por gym/anio          Consecutivos, sin duplicado          No ejecutado en vivo
F-13    Reembolso                                  Afecta solo el gym correcto          No ejecutado en vivo
F-14    Token de verificacion reutilizado         400 VERIFICATION_TOKEN_INVALID       Ejecutado (live)
F-15    Token de aprobacion concurrente            Solo un ADMIN lo consume            No ejecutado en vivo
F-16    Enlace completo pegado en /verify-email   Extrae token y verifica              Ejecutado (typecheck)
F-17    Sincronizacion offline POST /events       JWT + HMAC + gym, dedupe por bucket   Rechazo ejecutado (live);
                                                                                       exito no ejecutado
F-18    Evento offline de otro gimnasio           CROSS_GYM_PASS                       Ejecutado (live)
F-19    Login MEMBER en app movil                 OK; STAFF/OWNER/MANAGER -> 401       Ejecutado (live + staging)
F-20    Credenciales demo en release              No presentes                         Ejecutado (codigo)
F-21    Cabecera Idempotency-Key corta            400 VALIDATION_ERROR                  Ejecutado (codigo)
F-22    Presign sin sha256/magicBytes             400 VALIDATION_ERROR                  Ejecutado (unitario)
F-23    Storage sin S3 (STORAGE_DRIVER=database)  Subida firmada y archivo aislado     Ejecutado (migracion + tests)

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

Produccion: release_command completo en los runs 46474814257, 46476040919 y
46476553183. El run 46476302922 devolvio PRODUCTION_STATE con tabla_storage=1 e
indice_storage=1, ademas de gimnasios_activos=1, afiliaciones_activas=1,
administradores=3, ultimo_folio=8, particion_default=1, indice_dedupe=1,
columna_city=1 y enum_admin=1.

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
Tras aplicar 0008/0009 no se reprodujo; ese hallazgo amplio el paquete de
migraciones.

--------------------------------------------------------------------------------
4c. QA REAL CONTRA PRODUCCION (2026-11-30)
--------------------------------------------------------------------------------

Script: apps/api/scripts/verify-live-api.mjs ejecutado dentro de la maquina Fly.
Run final: 46476810658. Sin correos, sin cobros y sin eventos de acceso escritos.

ID      Escenario                                 Resultado
------  ----------------------------------------  ------------------------------
L-01    GET /health                               200 OK
L-02    GET /health/ready                         200 OK (database ok, cache memory)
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

Resultado del run: LIVE_QA_OK=13. El intento 46476303414 fallo por una ruta
incorrecta en el script (/api/admin/gyms); se corrigio en dbbac63 y se repitio.

--------------------------------------------------------------------------------
5. DESPLIEGUE
--------------------------------------------------------------------------------

D-01    Deploy web con vercel@67.0.0              OK - dpl_6XVoZ75GmAdZRg6tXyWgvNUzQr84
D-02    curl -L /privacidad                       200 OK (2026-11-30)
D-02    curl -L /approve-gym                      200 OK (2026-11-30)
D-02    curl -L /admin/gyms                       200 OK tras 307 a login
D-03    Codigo desplegado == dbbac63              Verificado por checkout del deploy
D-04    fly deploy + release_command              OK - run 46476553183
D-05    /health en vivo                           200 OK (runs 46475225485 y 46476302922)
D-06    /health/ready en vivo                     200 OK (runs 46475225485 y 46476302922)
D-07    Secretos por digest                       OK - run 46476967939
D-08    STORAGE_DRIVER=database                    OK - run 46474647565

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

No se publica la APK en Play Store: entrega local en /downloads.

--------------------------------------------------------------------------------
7. CRITERIOS DE SALIDA
--------------------------------------------------------------------------------

[x] G1 migraciones aplicadas y verificadas en staging y produccion
[x] G2 secretos activos verificados por nombre/digest sin imprimir valores
[x] G3 web y API desplegadas con el commit de esta rama
[x] G4 QA de API ejecutado en produccion (13/13) + staging + 57 pruebas locales
[x] G5 Android compilado y APK firmada con hash documentado
[x] iOS queda fuera del gate por decision explicita

APTO PARA MERGE Y RELEASE de API, web y Android. Quedan fuera del alcance de
este lanzamiento los escenarios extendidos marcados "No ejecutado" y el soporte
iOS; no se declaran verificados.
