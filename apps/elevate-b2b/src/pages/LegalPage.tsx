import React, { useEffect, useState } from 'react'
import { ArrowLeft, ShieldCheck, FileText, FileSignature, Mail, MapPin, Lock, Scale } from 'lucide-react'
import { ElevateLogo } from '../components/ElevateLogo'

import type { LegalDocB2B } from '../lib/legalConstants'
import { LEGAL_VERSION_B2B } from '../lib/legalConstants'
export type { LegalDocB2B }
export { LEGAL_VERSION_B2B }

interface LegalPageProps {
  initialDoc: LegalDocB2B
  onBack?: () => void
  onSwitchDoc?: (doc: LegalDocB2B) => void
}

export const LegalPage: React.FC<LegalPageProps> = ({
  initialDoc,
  onBack,
  onSwitchDoc,
}) => {
  const [doc, setDoc] = useState<LegalDocB2B>(initialDoc)

  useEffect(() => {
    setDoc(initialDoc)
  }, [initialDoc])

  const handleSelectDoc = (next: LegalDocB2B) => {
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
    <div className="min-h-screen max-w-full overflow-x-hidden obsidian-bg flex flex-col text-[#E8EDF5]">
      <header className="glass-header sticky top-0 z-30 px-4 sm:px-6 py-3.5">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Volver"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-white/[0.08] text-white transition cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <ElevateLogo variant="dark" size="sm" showTagline tagline="MARCO LEGAL B2B" />
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#D8B25A]/15 border border-[#D8B25A]/35 text-[#F4D584] text-[10px] font-bold tracking-wide">
            Versión {LEGAL_VERSION_B2B}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 py-6 sm:py-8 space-y-5">
        <div className="grid grid-cols-3 gap-1.5 glass-subcard rounded-2xl p-1.5">
          <button
            type="button"
            onClick={() => handleSelectDoc('contrato-b2b')}
            className={`py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              doc === 'contrato-b2b'
                ? 'bg-[#D8B25A] text-[#0B0C10]'
                : 'text-[#9AA3B8] hover:text-white'
            }`}
          >
            <FileSignature className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Contrato DPA</span>
            <span className="hidden sm:inline">Contrato B2B &amp; DPA</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectDoc('privacidad')}
            className={`py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              doc === 'privacidad'
                ? 'bg-[#D8B25A] text-[#0B0C10]'
                : 'text-[#9AA3B8] hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Privacidad</span>
            <span className="hidden sm:inline">Aviso de Privacidad</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectDoc('terminos')}
            className={`py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              doc === 'terminos'
                ? 'bg-[#D8B25A] text-[#0B0C10]'
                : 'text-[#9AA3B8] hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Términos</span>
            <span className="hidden sm:inline">Términos de Uso</span>
          </button>
        </div>

        {doc === 'contrato-b2b' ? (
          <article className="glass-card rounded-3xl p-6 sm:p-8 space-y-6 text-[#D6E1F0]">
            <header className="space-y-2 border-b border-white/10 pb-5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D8B25A]/15 border border-[#D8B25A]/35 text-[#F4D584] text-[11px] font-bold">
                <FileSignature className="w-3.5 h-3.5" />
                <span>Acuerdo SaaS Comercial &amp; Anexo DPA (LFPDPPP)</span>
              </div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Contrato de Licenciamiento SaaS B2B y Procesamiento de Datos (DPA)
              </h1>
              <p className="text-xs text-[#9AA3B8]">
                Última actualización: 24 de diciembre de 2026 · Versión {LEGAL_VERSION_B2B} · Aceptación electrónica (click-wrap)
              </p>
            </header>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">1. Objeto y licencia de software (SaaS)</h2>
              <p>
                <strong>Elévate IA / Elevate Node</strong> («el Proveedor»), con sede en Monterrey, Nuevo León, México, otorga al negocio afiliado («el Socio Comercial») una licencia limitada, no exclusiva, revocable e intransferible para acceder y operar la plataforma <strong>Elevate Node</strong> (panel administrativo B2B, portal móvil de colaboradores y escaparate de reservas B2C) bajo el plan comercial configurado en su cuenta (<strong>Plan Flexible</strong> con tarifa por cita concretada y amortización de configuración inicial, o <strong>Plan Fijo mensual</strong>).
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">2. Independencia fiscal — Artículo 113-A LISR</h2>
              <p>
                Las partes acuerdan expresamente que <strong>Elevate Node provee únicamente infraestructura tecnológica (SaaS)</strong>. En los pagos realizados mediante <strong>transferencia SPEI directa</strong>, los fondos se depositan directamente en la cuenta bancaria (CLABE) del Socio Comercial sin pasar por cuentas de Elevate Node.
              </p>
              <ul className="list-disc pl-5 space-y-1 text-sm text-[#C7CFDF]">
                <li>Elevate Node <strong>no actúa como plataforma de intermediación</strong> ni recauda fondos de terceros en pagos SPEI directos.</li>
                <li>El Socio Comercial es el <strong>único responsable</strong> de declarar sus ingresos ante el Servicio de Administración Tributaria (SAT) y emitir los Comprobantes Fiscales Digitales por Internet (CFDI) que sus clientes soliciten.</li>
                <li>En caso de habilitar cobros con tarjeta mediante Stripe, se operará bajo el esquema de cuenta conectada directa aplicable, conservando el Socio Comercial la titularidad de la relación comercial y fiscal con su cliente final.</li>
              </ul>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">3. Validación de anticipos SPEI, disputas y contracargos</h2>
              <p>
                Los comprobantes de transferencia cargados por los clientes constituyen únicamente evidencia informativa de aviso. <strong>La verificación efectiva del abono en la aplicación o estado de cuenta bancaria antes de confirmar la cita es responsabilidad exclusiva del Socio Comercial.</strong>
              </p>
              <p>
                Cualquier reembolso, crédito o disputa con clientes finales derivada de la prestación del servicio, horarios, calidad o cancelaciones se gestiona directamente entre el Socio Comercial y su cliente. En pagos con tarjeta, el Socio Comercial se obliga a registrar la llegada/asistencia (<em>check-in</em>) y respetar las políticas publicadas para respaldo ante posibles contracargos bancarios.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">4. Tarifas de plataforma y cortes semanales</h2>
              <p>
                El Socio Comercial se obliga a liquidar puntualmente el saldo acumulado de uso de plataforma reflejado en su panel (<code>platform_balance_due</code>), correspondiente a las tarifas de mantenimiento por cita concretada, parcialidades de configuración inicial (<em>setup</em>) o mensualidad fija contratada. El incumplimiento prolongado puede derivar en la suspensión temporal de nuevas reservas en línea (modo consulta) hasta regularizar el saldo, sin eliminar el acceso a la consulta de sus datos.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">5. Bitácoras sanitarias (COFEPRIS/RPBI), alertas operativas y herramientas auxiliares</h2>
              <p>
                Las bitácoras digitales de limpieza, desinfección, cambio de barbicida, manejo de residuos RPBI, exportación CSV, escudo de reputación (Google Reviews) y alertas de contingencia disponibles en Elevate Node constituyen exclusivamente <strong>herramientas digitales auxiliares de registro y apoyo operativo</strong>.
              </p>
              <p>
                La ejecución material de los protocolos sanitarios, la vigencia de avisos de funcionamiento o licencias y <strong>la responsabilidad sanitaria y normativa ante COFEPRIS, Secretaría de Salud y cualquier autoridad competente permanecen en todo momento de forma exclusiva en el Socio Comercial y su establecimiento</strong>.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">6. Anexo DPA — Encargado de Datos Personales (LFPDPPP)</h2>
              <p>
                Conforme a la <strong>Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP)</strong> y su Reglamento:
              </p>
              <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#C7CFDF]">
                <li><strong>Roles:</strong> El <strong>Socio Comercial</strong> es el <em>Responsable</em> de los datos personales de sus clientes y colaboradores (incluyendo notas técnicas/estéticas). <strong>Elevate Node</strong> actúa exclusivamente como <em>Encargado</em> y trata los datos únicamente conforme a las instrucciones del Socio Comercial para operar la plataforma.</li>
                <li><strong>Deber del Socio Comercial:</strong> Mantener actualizado su propio aviso de privacidad o reglas del establecimiento, obtener consentimiento cuando corresponda y limitar el uso de los datos de clientes a la prestación del servicio.</li>
                <li><strong>Medidas de seguridad del Encargado:</strong> Cifrado en tránsito (TLS/HTTPS), aislamiento lógico multi-tenant mediante <em>Row Level Security</em> (RLS) en base de datos, restricción de columnas sensibles (PINs/tokens) y control de acceso por roles (Owner PIN y portal QR+PIN para personal).</li>
                <li><strong>Subencargados tecnológicos autorizados:</strong> <strong>Supabase</strong> (base de datos, autenticación y almacenamiento), <strong>Vercel</strong> (alojamiento de aplicaciones web) y <strong>Stripe</strong> (procesamiento de pagos con tarjeta cuando el negocio lo habilita).</li>
                <li><strong>Incidentes de seguridad:</strong> En caso de detectar una vulneración de seguridad que afecte significativamente datos personales del Socio Comercial, Elevate Node notificará al correo registrado en un plazo razonable para coordinar las medidas de contención conforme a la LFPDPPP.</li>
                <li><strong>Terminación y portabilidad:</strong> Al concluir la relación comercial, el Socio Comercial podrá exportar su información operativa (citas y libro contable en CSV/Excel) y solicitar la eliminación definitiva de sus registros operativos conforme a la ley.</li>
              </ul>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">7. Legislación y jurisdicción</h2>
              <p>
                Este contrato se rige por las leyes aplicables de los <strong>Estados Unidos Mexicanos</strong> (incluyendo el Código de Comercio en materia de aceptación electrónica y firma de mensajes de datos). Para cualquier controversia, las partes se someten a los tribunales competentes de <strong>Monterrey, Nuevo León, México</strong>.
              </p>
            </section>
          </article>
        ) : doc === 'privacidad' ? (
          <article className="glass-card rounded-3xl p-6 sm:p-8 space-y-6 text-[#D6E1F0]">
            <header className="space-y-2 border-b border-white/10 pb-5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[11px] font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>LFPDPPP · México</span>
              </div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Aviso de Privacidad Integral (Socios B2B y Personal)
              </h1>
              <p className="text-xs text-[#9AA3B8]">
                Última actualización: 21 de diciembre de 2026 · Versión {LEGAL_VERSION_B2B}
              </p>
            </header>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">1. Identidad del responsable</h2>
              <p>
                <strong>Elévate IA / Elevate Node</strong>, con domicilio operativo en <strong>Monterrey, Nuevo León, México</strong>, es responsable del tratamiento de los datos personales de los titulares y administradores de negocios afiliados en cumplimiento de la <strong>LFPDPPP</strong>.
              </p>
              <div className="flex flex-wrap gap-3 text-xs text-[#9AA3B8] pt-1">
                <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-[#D8B25A]" /> Monterrey, Nuevo León, México</span>
                <span className="inline-flex items-center gap-1"><Mail className="w-3.5 h-3.5 text-[#D8B25A]" /> Xavieraivillanueva@gmail.com</span>
              </div>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">2. Datos que recopilamos y finalidades</h2>
              <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#C7CFDF]">
                <li><strong>Cuenta de socio:</strong> nombre comercial, correo electrónico, teléfono de contacto, ubicación del negocio, logotipos/imágenes y datos de recepción SPEI (banco, titular y CLABE) que decides mostrar a tus clientes.</li>
                <li><strong>Personal vinculado:</strong> nombre, rol, foto opcional y token técnico de dispositivo para el portal operativo QR + PIN.</li>
                <li><strong>Registro de aceptación legal:</strong> fecha/hora, versión del documento e identificador de cuenta que firma electrónicamente este contrato.</li>
                <li><strong>Finalidad principal:</strong> habilitar tu panel B2B, recibir reservas en tiempo real, emitir alertas Web Push y llevar control contable interno.</li>
              </ul>
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 text-xs flex items-start gap-2.5 mt-2">
                <Lock className="w-4 h-4 text-[#D8B25A] shrink-0 mt-0.5" />
                <p>
                  Respecto a los datos de <strong>tus clientes finales</strong>, Elevate Node actúa únicamente como <strong>Encargado</strong> bajo el Anexo DPA del Contrato B2B. No vendemos ni compartimos tu cartera de clientes con terceros ni competidores.
                </p>
              </div>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">3. Derechos ARCO y autoridad garante</h2>
              <p>
                Puedes ejercer tus derechos de <strong>Acceso, Rectificación, Cancelación y Oposición (ARCO)</strong> o revocar tu consentimiento enviando un correo a <strong>Xavieraivillanueva@gmail.com</strong>. Responderemos en un plazo máximo de <strong>20 días hábiles</strong>. Ante cualquier inconformidad puedes acudir a la <strong>Secretaría Anticorrupción y Buen Gobierno</strong>.
              </p>
            </section>
          </article>
        ) : (
          <article className="glass-card rounded-3xl p-6 sm:p-8 space-y-6 text-[#D6E1F0]">
            <header className="space-y-2 border-b border-white/10 pb-5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/15 text-[#E8C875] text-[11px] font-bold">
                <Scale className="w-3.5 h-3.5" />
                <span>Términos de Uso B2B · México</span>
              </div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Términos de Uso de la Consola B2B
              </h1>
              <p className="text-xs text-[#9AA3B8]">
                Última actualización: 24 de diciembre de 2026 · Versión {LEGAL_VERSION_B2B}
              </p>
            </header>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">1. Seguridad de accesos y Owner PIN</h2>
              <p>
                El Socio Comercial es responsable de resguardar sus credenciales de inicio de sesión, su <strong>PIN de Propietario</strong> y los accesos QR+PIN asignados a su equipo. Se recomienda revocar inmediatamente cualquier dispositivo de un colaborador que deje de laborar en el negocio.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">2. Contenido publicado y exactitud de precios</h2>
              <p>
                El Socio Comercial garantiza que posee los derechos sobre los logotipos, nombres y fotografías subidos a su escaparate público, así como la veracidad de precios, horarios, dirección y cuenta CLABE configurada.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">3. Responsabilidad sanitaria y bitácoras digitales (COFEPRIS/RPBI)</h2>
              <p>
                Los checklists y bitácoras digitales de limpieza, desinfección, control de insumos o RPBI son únicamente una <strong>herramienta de registro documental</strong>. Elevate Node no sustituye la supervisión física ni emite aval sanitario alguno; la <strong>responsabilidad sanitaria y de cumplimiento ante Secretaría de Salud / COFEPRIS</strong> permanece exclusivamente en el establecimiento y su titular.
              </p>
            </section>

            <section className="space-y-2 text-sm leading-relaxed">
              <h2 className="text-base font-bold text-white">4. Disponibilidad y soporte</h2>
              <p>
                Elevate Node realiza esfuerzos razonables para mantener disponibilidad continua y respaldos periódicos, pudiendo efectuar mantenimientos programados con aviso previo. Estos Términos se complementan con el <strong>Contrato B2B &amp; Anexo DPA</strong> y se rigen por las leyes de los Estados Unidos Mexicanos (Monterrey, Nuevo León).
              </p>
            </section>
          </article>
        )}

        <footer className="text-center text-[11px] text-[#7D93B2] pb-6 space-y-1">
          <p>Elevate Node · Plataforma de gestión y reservas B2B · Monterrey, N.L., México</p>
          <p>Contacto legal y privacidad: <a href="mailto:Xavieraivillanueva@gmail.com" className="underline hover:text-white">Xavieraivillanueva@gmail.com</a></p>
        </footer>
      </main>
    </div>
  )
}
