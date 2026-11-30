import { ThemeToggle } from '@/ui/primitives/ThemeToggle'

export const metadata = {
  title: 'Términos de uso · Ludus GYM',
  description: 'Condiciones de uso de la app de socios y la consola web de Ludus GYM.',
}

export default function TermsPage() {
  return (
    <main className="relative min-h-screen px-6 py-16">
      <div className="absolute right-5 top-5 z-20 md:right-9 md:top-9">
        <ThemeToggle />
      </div>

      <section className="mx-auto w-full max-w-3xl border border-hairline bg-surface p-8 md:p-12">
        <p className="font-display text-sm font-extrabold uppercase tracking-[0.24em] text-ink">
          Ludus<span className="text-volt">.</span>
        </p>
        <h1 className="mt-8 font-display text-4xl font-extrabold uppercase leading-none tracking-[-0.04em] text-ink">
          Términos de uso
        </h1>
        <p className="mt-4 text-xs uppercase tracking-[0.12em] text-muted">
          Última actualización: 30 de noviembre de 2026
        </p>

        <div className="mt-10 space-y-8 text-sm leading-relaxed text-muted">
          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.08em] text-ink">
              1. Alcance
            </h2>
            <p className="mt-3">
              Estos términos regulan el uso de la app Android de socios, la consola web y los
              servicios de Ludus GYM. Al descargar, instalar o usar cualquiera de ellos aceptas
              estos términos y el{' '}
              <a className="text-ink underline underline-offset-4" href="/privacidad">
                aviso de privacidad
              </a>
              .
            </p>
          </div>

          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.08em] text-ink">
              2. Cuentas y acceso
            </h2>
            <p className="mt-3">
              La app de socios está disponible únicamente para personas con una membresía vigente y
              un correo verificado. La consola web está reservada al personal autorizado de cada
              gimnasio. Debes usar tus propias credenciales y avisar al gimnasio si sospechas de un
              acceso no autorizado.
            </p>
          </div>

          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.08em] text-ink">
              3. Membresías, cobros y reembolsos
            </h2>
            <p className="mt-3">
              Los importes se muestran en pesos mexicanos. Los cobros, reembolsos y cancelaciones se
              rigen por el contrato de membresía que tengas con tu gimnasio. La app muestra el
              estado de tu membresía pero no sustituye ese contrato.
            </p>
          </div>

          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.08em] text-ink">
              4. Uso permitido
            </h2>
            <p className="mt-3">
              No está permitido compartir credenciales, manipular el código de acceso QR, intentar
              acceder a datos de otro gimnasio ni automatizar el servicio sin autorización. El uso
              indebido puede derivar en la suspensión del acceso.
            </p>
          </div>

          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.08em] text-ink">
              5. Disponibilidad y cambios
            </h2>
            <p className="mt-3">
              Podemos actualizar la app y los servicios para mejorarlos o mantenerlos seguros. Algunas
              funciones pueden no estar disponibles durante el mantenimiento. Publicaremos los cambios
              relevantes en este sitio.
            </p>
          </div>

          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.08em] text-ink">
              6. Soporte y contacto
            </h2>
            <p className="mt-3">
              Para soporte, consultas sobre tu cuenta o solicitudes relacionadas con tus datos, escribe
              a{' '}
              <a className="text-ink underline underline-offset-4" href="mailto:operacion@ludusgym.mx">
                operacion@ludusgym.mx
              </a>
              .
            </p>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap gap-6 border-t border-hairline pt-6 text-xs">
          <a className="text-ink underline underline-offset-4" href="/apk">
            Descarga de la app
          </a>
          <a className="text-ink underline underline-offset-4" href="/privacidad">
            Aviso de privacidad
          </a>
        </div>
      </section>
    </main>
  )
}
