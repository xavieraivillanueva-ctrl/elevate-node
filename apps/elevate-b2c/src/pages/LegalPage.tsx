import React, { useEffect, useState } from 'react'
import { ArrowLeft, ShieldCheck, FileText, Mail, MapPin, Lock, Scale } from 'lucide-react'
import { ElevateLogo } from '../components/ElevateLogo'

export type LegalDoc = 'privacidad' | 'terminos'
export const LEGAL_VERSION = 'v1.0-2026-12'

interface LegalPageProps {
  initialDoc: LegalDoc
  onBack?: () => void
  onSwitchDoc?: (doc: LegalDoc) => void
}

export const LegalPage: React.FC<LegalPageProps> = ({
  initialDoc,
  onBack,
  onSwitchDoc,
}) => {
  const [doc, setDoc] = useState<LegalDoc>(initialDoc)

  useEffect(() => {
    setDoc(initialDoc)
  }, [initialDoc])

  const handleSelectDoc = (next: LegalDoc) => {
    setDoc(next)
    onSwitchDoc?.(next)
    try {
      window.history.replaceState({ elevateNav: 'legal' }, '', `/${next}`)
    } catch {
      // ignore
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="min-h-screen pearl-bg flex flex-col">
      <header className="glass-header-light sticky top-0 z-30 px-4 sm:px-6 py-3.5">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Volver"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-[#0A1628]/[0.06] text-[#0A1628] transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <ElevateLogo variant="light" size="sm" showTagline tagline="CENTRO LEGAL" />
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#0A1628]/[0.06] text-[#5C6D85] text-[10px] font-bold tracking-wide">
            Versión {LEGAL_VERSION}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 sm:py-8 space-y-5">
        {/* Tabs */}
        <div className="grid grid-cols-2 gap-1.5 glass-card-light rounded-2xl p-1.5">
          <button
            type="button"
            onClick={() => handleSelectDoc('privacidad')}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              doc === 'privacidad'
                ? 'bg-[#0A1628] text-[#F4D584] shadow-sm'
                : 'text-[#5C6D85] hover:text-[#0A1628]'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Aviso de Privacidad</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectDoc('terminos')}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              doc === 'terminos'
                ? 'bg-[#0A1628] text-[#F4D584] shadow-sm'
                : 'text-[#5C6D85] hover:text-[#0A1628]'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>Términos de Uso</span>
          </button>
        </div>

        {doc === 'privacidad' ? (
          <article className="glass-card-light rounded-3xl p-6 sm:p-8 space-y-6 text-[#132238]">
            <header className="space-y-2 border-b border-[#0A1628]/10 pb-5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>LFPDPPP · México</span>
              </div>
              <h1 className="text-2xl font-bold text-[#0A1628] tracking-tight">
                Aviso de Privacidad Integral
              </h1>
              <p className="text-xs text-[#5C6D85]">
                Última actualización: 21 de diciembre de 2026 · Vigente para usuarios y visitantes de Elevate Node (B2C)
              </p>
            </header>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">1. Identidad y domicilio del responsable</h2>
              <p>
                <strong>Elévate IA / Elevate Node</strong> (en lo sucesivo, «Elevate Node»), con sede operativa en <strong>Monterrey, Nuevo León, México</strong>, emite el presente Aviso de Privacidad en cumplimiento con la <strong>Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP)</strong> y su Reglamento.
              </p>
              <div className="flex flex-wrap gap-3 text-xs text-[#5C6D85] pt-1">
                <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-[#C89624]" /> Monterrey, Nuevo León, México</span>
                <span className="inline-flex items-center gap-1"><Mail className="w-3.5 h-3.5 text-[#C89624]" /> Xavieraivillanueva@gmail.com</span>
              </div>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">2. Delimitación de roles (Responsable vs. Encargado)</h2>
              <p>
                Cuando agendas una cita en el perfil de un estudio o negocio afiliado, dicho <strong>negocio es el Responsable</strong> del tratamiento de tus datos personales para la prestación del servicio que reservas. <strong>Elevate Node actúa como Encargado</strong> de la infraestructura tecnológica (conforme a los artículos 14 y 50 del Reglamento de la LFPDPPP), procesando tu información por cuenta y orden del negocio para gestionar tu agenda, confirmaciones y recordatorios.
              </p>
              <p>
                Respecto a la creación y administración de tu cuenta personal dentro de Elevate Node (correo electrónico, sesión y notificaciones), Elevate Node funge como Responsable.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">3. Datos personales que tratamos</h2>
              <ul className="list-disc pl-5 space-y-1.5 text-sm">
                <li><strong>Identificación y contacto:</strong> nombre y apellido, número de teléfono celular y correo electrónico (opcional en reservas de invitado).</li>
                <li><strong>Información de reserva:</strong> negocio seleccionado, servicio, especialista, fecha, horario, historial de citas y estado de asistencia.</li>
                <li><strong>Evidencia de pago (SPEI):</strong> comprobante de transferencia (imagen o PDF) que decides adjuntar para validar tu anticipo o liquidación con el negocio.</li>
                <li><strong>Notas de servicio:</strong> preferencias o notas técnicas que el negocio registra para atenderte adecuadamente (por ejemplo, estilo o cuidados previos).</li>
                <li><strong>Datos técnicos de notificación:</strong> identificador cifrado de suscripción Web Push cuando autorizas alertas en tu dispositivo.</li>
              </ul>
              <div className="p-3.5 rounded-2xl bg-[#0A1628]/[0.04] border border-[#0A1628]/10 text-xs flex items-start gap-2.5 mt-2">
                <Lock className="w-4 h-4 text-[#C89624] shrink-0 mt-0.5" />
                <p>
                  <strong>Datos bancarios protegidos:</strong> Elevate Node <strong>no almacena números de tarjeta bancaria, CVV ni contraseñas bancarias</strong>. Cuando un negocio habilita pagos con tarjeta, estos son procesados directamente por procesadores certificados PCI-DSS (Stripe). En transferencias SPEI, el pago se realiza desde tu propio banco directo a la CLABE del negocio.
                </p>
              </div>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">4. Finalidades del tratamiento</h2>
              <p><strong>Finalidades primarias (necesarias para el servicio):</strong></p>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                <li>Crear, confirmar, reprogramar o cancelar tus citas en el negocio elegido.</li>
                <li>Facilitar al negocio la identificación y validación de anticipos o liquidaciones.</li>
                <li>Enviarte notificaciones operativas sobre tu reserva (confirmación, cambios y recordatorios).</li>
                <li>Brindar soporte técnico, seguridad y prevención de uso fraudulento o reservas duplicadas.</li>
              </ul>
              <p className="pt-1"><strong>Finalidades secundarias (opcionales):</strong></p>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                <li>Enviarte recordatorios de mantenimiento/retoque o promociones del negocio donde agendaste.</li>
                <li>Generar estadísticas agregadas y anónimas para mejorar la calidad de la plataforma.</li>
              </ul>
              <p className="text-xs text-[#5C6D85]">
                Puedes oponerte a las finalidades secundarias en cualquier momento escribiendo a <strong>Xavieraivillanueva@gmail.com</strong> o desactivando las notificaciones en tu dispositivo.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">5. Transferencias y proveedores tecnológicos</h2>
              <p>
                Tus datos se comparten únicamente con el <strong>negocio donde reservas</strong> y con proveedores tecnológicos indispensables para operar la plataforma bajo estrictos acuerdos de confidencialidad y seguridad (infraestructura en la nube y base de datos: <strong>Supabase</strong>; alojamiento web: <strong>Vercel</strong>; procesamiento de pagos con tarjeta cuando aplica: <strong>Stripe</strong>). No vendemos ni comercializamos tus datos personales a terceros.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">6. Derechos ARCO y revocación del consentimiento</h2>
              <p>
                Tienes derecho a <strong>Acceder, Rectificar, Cancelar u Oponerte (Derechos ARCO)</strong> al tratamiento de tus datos personales, así como a revocar el consentimiento otorgado. Para ejercerlos, envía una solicitud al correo <strong>Xavieraivillanueva@gmail.com</strong> indicando:
              </p>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                <li>Tu nombre completo, teléfono o correo asociado a tu cuenta/reserva.</li>
                <li>Descripción clara del derecho que deseas ejercer y, en su caso, el dato a corregir o eliminar.</li>
              </ul>
              <p>
                Responderemos en un plazo máximo de <strong>20 días hábiles</strong> conforme a la LFPDPPP. Si consideras que tu derecho a la protección de datos ha sido vulnerado, puedes acudir ante la autoridad garante competente en México: la <strong>Secretaría Anticorrupción y Buen Gobierno</strong>.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">7. Medidas de seguridad y cambios al aviso</h2>
              <p>
                Implementamos controles técnicos y administrativos como cifrado en tránsito (TLS/HTTPS), aislamiento estricto de datos por negocio (Row Level Security), control de acceso por roles y minimización de datos públicos. Cualquier actualización a este Aviso de Privacidad se publicará en esta misma página indicando la nueva fecha y versión.
              </p>
            </section>
          </article>
        ) : (
          <article className="glass-card-light rounded-3xl p-6 sm:p-8 space-y-6 text-[#132238]">
            <header className="space-y-2 border-b border-[#0A1628]/10 pb-5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
                <Scale className="w-3.5 h-3.5" />
                <span>Condiciones de Uso B2C · México</span>
              </div>
              <h1 className="text-2xl font-bold text-[#0A1628] tracking-tight">
                Términos y Condiciones de Uso
              </h1>
              <p className="text-xs text-[#5C6D85]">
                Última actualización: 21 de diciembre de 2026 · Versión {LEGAL_VERSION}
              </p>
            </header>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">1. Naturaleza del servicio</h2>
              <p>
                <strong>Elevate Node</strong> es una plataforma tecnológica de software como servicio (SaaS) que permite a negocios independientes publicar su agenda, servicios y disponibilidad para que sus clientes reserven citas en línea. <strong>Elevate Node no presta servicios de belleza, estética, barbería, salud ni similares.</strong> El negocio afiliado es el único responsable de la calidad, precios, horarios, ejecución, atención al cliente y facturación fiscal (CFDI) de cada servicio reservado.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">2. Anticipos y transferencias SPEI directas</h2>
              <p>
                Cuando un negocio solicita un anticipo mediante transferencia bancaria <strong>SPEI directa</strong>, el pago se realiza directamente desde tu institución bancaria hacia la <strong>CLABE del negocio afiliado</strong>. <strong>Elevate Node no recauda, custodia ni intermedia fondos de terceros</strong> en pagos SPEI directos.
              </p>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                <li>Al subir tu comprobante, tu horario queda temporalmente apartado en estado <em>«SPEI pendiente»</em>.</li>
                <li>La verificación final del abono en su cuenta bancaria y la confirmación definitiva de la cita corresponden exclusivamente al negocio.</li>
                <li>Te recomendamos escribir tu <strong>nombre y apellido exactos</strong> en el concepto de transferencia para agilizar la validación.</li>
              </ul>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">3. Cancelaciones, reprogramaciones y reembolsos</h2>
              <p>
                Cada negocio establece su propia <strong>ventana mínima de anticipación</strong> para reprogramar o cancelar citas (visible antes de confirmar y dentro de tu enlace de gestión de cita).
              </p>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                <li>Si reprogramas o cancelas <strong>antes</strong> del plazo límite, conservas tu espacio/anticipo conforme a las reglas publicadas por el negocio.</li>
                <li>Si cancelas fuera de plazo o no asistes (<em>no-show</em>), el anticipo puede no ser reembolsable según la política del negocio.</li>
                <li>Cualquier solicitud de reembolso, cambio o aclaración sobre tu anticipo se gestiona <strong>directamente con el negocio afiliado</strong> donde realizaste la reserva.</li>
              </ul>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">4. Uso aceptable y seguridad</h2>
              <p>
                Te comprometes a proporcionar datos verídicos al agendar y a no realizar reservas falsas, subir comprobantes alterados ni interferir con la operación de la plataforma. Elevate Node y los negocios afiliados se reservan el derecho de cancelar citas o bloquear cuentas ante indicios de fraude o abuso.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">5. Propiedad intelectual y limitación de responsabilidad</h2>
              <p>
                El software, diseño, marcas y código de Elevate Node son propiedad exclusiva de Elévate IA. Los logotipos, fotografías y nombres comerciales de cada estudio pertenecen a su respectivo titular. En la máxima medida permitida por la ley, Elevate Node no será responsable por daños indirectos, cancelaciones atribuibles al negocio ni disputas sobre servicios prestados por terceros.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-[#0A1628]">6. Legislación aplicable y jurisdicción</h2>
              <p>
                Estos Términos se rigen por las leyes federales de los <strong>Estados Unidos Mexicanos</strong>. Para cualquier controversia relacionada con el uso de la plataforma tecnológica, las partes se someten a los tribunales competentes de <strong>Monterrey, Nuevo León, México</strong>.
              </p>
            </section>
          </article>
        )}

        <footer className="text-center text-[11px] text-[#7D8DA3] pb-6 space-y-1">
          <p>Elevate Node · Infraestructura SaaS para reservas en línea · Monterrey, N.L., México</p>
          <p>Contacto legal y privacidad: <a href="mailto:Xavieraivillanueva@gmail.com" className="underline hover:text-[#0A1628]">Xavieraivillanueva@gmail.com</a></p>
        </footer>
      </main>
    </div>
  )
}
