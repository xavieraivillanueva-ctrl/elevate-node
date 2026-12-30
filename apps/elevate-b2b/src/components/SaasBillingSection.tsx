import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle, Check, CheckCircle2, Clock, Copy, CreditCard, ExternalLink,
  ImagePlus, Landmark, Loader2, RefreshCw, Upload, XCircle,
} from 'lucide-react'
import { supabase } from '../lib/supabase'

interface BillingBusiness {
  id: string
  client_folio?: string
  name: string
  maintenance_plan: string
  monthly_fixed_fee: number
  maintenance_fee_per_booking: number
  setup_total_amount: number
  setup_paid_amount: number
  platform_balance_due: number
  billing_cycle_day: number
  next_billing_date?: string | null
  last_billing_reminder_at?: string | null
  is_open: boolean
  platform_suspended: boolean
}

interface BillingSettings {
  beneficiary_name?: string
  bank_name?: string
  spei_clabe?: string
  support_whatsapp?: string
  payment_notes?: string
  reminder_days_before?: number
}

interface PaymentSubmission {
  id: string
  amount: number
  applied_to: 'balance' | 'setup'
  payment_method: string
  reference_code?: string | null
  billing_period?: string | null
  receipt_url: string
  notes?: string | null
  status: 'pending_review' | 'approved' | 'rejected'
  rejection_reason?: string | null
  reviewed_at?: string | null
  created_at: string
}

interface SaasPayment {
  id: string
  amount: number
  applied_to: 'balance' | 'setup'
  payment_method: string
  notes?: string | null
  created_at: string
}

const mxn = (n: number) => `$${Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

function fmtDate(d?: string | null): string {
  if (!d) return 'Por definir'
  try {
    const dt = new Date(d.length === 10 ? `${d}T12:00:00` : d)
    return dt.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return d
  }
}

export const SaasBillingSection: React.FC<{
  businessId: string
  onPendingChange?: (count: number) => void
}> = ({ businessId, onPendingChange }) => {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [biz, setBiz] = useState<BillingBusiness | null>(null)
  const [settings, setSettings] = useState<BillingSettings>({})
  const [submissions, setSubmissions] = useState<PaymentSubmission[]>([])
  const [payments, setPayments] = useState<SaasPayment[]>([])

  const [amount, setAmount] = useState('')
  const [appliedTo, setAppliedTo] = useState<'balance' | 'setup'>('balance')
  const [referenceCode, setReferenceCode] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [copiedClabe, setCopiedClabe] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const loadState = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('partner_get_saas_billing_state', {
        p_business_id: businessId,
      })
      if (rpcErr || !data?.ok) {
        setError(rpcErr?.message || data?.error || 'No se pudo cargar tu estado de suscripción.')
        return
      }
      const nextBiz = data.business as BillingBusiness
      const nextSubs = (data.submissions || []) as PaymentSubmission[]
      setBiz(nextBiz)
      setSettings((data.settings || {}) as BillingSettings)
      setSubmissions(nextSubs)
      setPayments((data.payments || []) as SaasPayment[])
      const pendingCount = nextSubs.filter(s => s.status === 'pending_review').length
      onPendingChange?.(pendingCount)

      const suggested = Number(nextBiz.platform_balance_due) > 0
        ? Number(nextBiz.platform_balance_due)
        : Number(nextBiz.monthly_fixed_fee || 0)
      setAmount(prev => prev || (suggested > 0 ? String(suggested) : ''))
    } catch {
      setError('Error de conexión al consultar tu suscripción.')
    } finally {
      setLoading(false)
    }
  }, [businessId, onPendingChange])

  useEffect(() => {
    void loadState()
  }, [loadState])

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] || null
    if (!picked) return
    if (picked.size > 8 * 1024 * 1024) {
      setFeedback({ ok: false, text: 'El archivo debe pesar máximo 8 MB.' })
      return
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setFile(picked)
    setPreviewUrl(picked.type.startsWith('image/') ? URL.createObjectURL(picked) : null)
    setFeedback(null)
  }

  const handleCopyClabe = async () => {
    if (!settings.spei_clabe) return
    try {
      await navigator.clipboard.writeText(settings.spei_clabe)
      setCopiedClabe(true)
      setTimeout(() => setCopiedClabe(false), 2000)
    } catch {
      // ignore
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFeedback(null)
    const numAmt = Number(amount)
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setFeedback({ ok: false, text: 'Ingresa un monto válido mayor a $0.' })
      return
    }
    if (!file) {
      setFeedback({ ok: false, text: 'Adjunta la captura o comprobante PDF de tu transferencia.' })
      return
    }

    setSubmitting(true)
    try {
      const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `saas-receipts/${businessId}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage
        .from('elevate-media')
        .upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false })
      if (upErr) {
        setFeedback({ ok: false, text: `No se pudo subir el archivo: ${upErr.message}` })
        return
      }
      const { data: pubData } = supabase.storage.from('elevate-media').getPublicUrl(path)
      const receiptUrl = pubData.publicUrl

      const { data: res, error: rpcErr } = await supabase.rpc('partner_submit_saas_payment_receipt', {
        p_business_id: businessId,
        p_amount: numAmt,
        p_receipt_url: receiptUrl,
        p_reference_code: referenceCode.trim() || null,
        p_applied_to: appliedTo,
        p_notes: notes.trim() || null,
      })

      if (rpcErr || !res?.ok) {
        setFeedback({ ok: false, text: res?.error || rpcErr?.message || 'No se pudo enviar el comprobante.' })
        return
      }

      setFeedback({ ok: true, text: '¡Comprobante enviado! Dirección lo revisará y recibirás aviso en cuanto quede aprobado.' })
      setReferenceCode('')
      setNotes('')
      setFile(null)
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      setPreviewUrl(null)
      if (fileRef.current) fileRef.current.value = ''
      await loadState()
    } catch {
      setFeedback({ ok: false, text: 'Error de conexión al enviar el comprobante.' })
    } finally {
      setSubmitting(false)
    }
  }

  if (loading && !biz) {
    return (
      <div className="glass-card rounded-2xl p-8 flex items-center justify-center gap-2 text-xs text-[#8B93A7]">
        <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" />
        <span>Cargando estado de suscripción…</span>
      </div>
    )
  }

  if (error || !biz) {
    return (
      <div className="glass-card rounded-2xl p-5 border border-rose-400/30 text-xs text-rose-300 flex items-center justify-between gap-3">
        <span>{error || 'No se encontró información de suscripción.'}</span>
        <button type="button" onClick={() => void loadState()} className="px-3 py-1.5 rounded-lg bg-white/10 text-white cursor-pointer">
          Reintentar
        </button>
      </div>
    )
  }

  const isFixed = biz.maintenance_plan === 'fixed' || biz.maintenance_plan === 'monthly'
  const balanceDue = Number(biz.platform_balance_due || 0)
  const setupPending = Math.max(0, Number(biz.setup_total_amount || 0) - Number(biz.setup_paid_amount || 0))
  const pendingSub = submissions.find(s => s.status === 'pending_review')
  const statusLabel = pendingSub
    ? 'Comprobante en revisión'
    : balanceDue > 0
      ? `Saldo pendiente ${mxn(balanceDue)}`
      : 'Al corriente'
  const statusClass = pendingSub
    ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
    : balanceDue > 0
      ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
      : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'

  return (
    <div className="space-y-4">
      {/* Plan Status Card */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-white flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#D8B25A]" />
                Suscripción Elevate Node
              </span>
              {biz.client_folio && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/35">
                  {biz.client_folio}
                </span>
              )}
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusClass}`}>
                {statusLabel}
              </span>
            </div>
            <p className="text-xs text-[#8B93A7] mt-1">
              Recibirás avisos automáticos {settings.reminder_days_before ?? 3} días antes de tu fecha de corte.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadState()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] text-xs text-[#C7CFDF] hover:text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="glass-subcard rounded-xl p-3">
            <p className="text-[10.5px] text-[#8B93A7]">Plan actual</p>
            <p className="text-base font-bold text-white mt-0.5 tabular-nums">
              {isFixed ? `${mxn(biz.monthly_fixed_fee)}/mes` : `${mxn(biz.maintenance_fee_per_booking)}/cita`}
            </p>
            <p className="text-[10px] text-[#8B93A7]">{isFixed ? 'Renta fija sin setup' : 'Plan flexible'}</p>
          </div>
          <div className="glass-subcard rounded-xl p-3">
            <p className="text-[10.5px] text-[#8B93A7]">Próximo corte</p>
            <p className="text-base font-bold text-[#F4D584] mt-0.5">{fmtDate(biz.next_billing_date)}</p>
            <p className="text-[10px] text-[#8B93A7]">Día {biz.billing_cycle_day} de cada mes</p>
          </div>
          <div className="glass-subcard rounded-xl p-3">
            <p className="text-[10.5px] text-[#8B93A7]">Saldo por pagar</p>
            <p className={`text-base font-bold mt-0.5 tabular-nums ${balanceDue > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
              {mxn(balanceDue)} MXN
            </p>
            <p className="text-[10px] text-[#8B93A7]">{balanceDue > 0 ? 'Pendiente de pago' : 'Sin adeudo'}</p>
          </div>
          <div className="glass-subcard rounded-xl p-3">
            <p className="text-[10.5px] text-[#8B93A7]">Setup pendiente</p>
            <p className="text-base font-bold text-white mt-0.5 tabular-nums">
              {biz.setup_total_amount > 0 ? `${mxn(setupPending)} MXN` : 'Sin setup'}
            </p>
            <p className="text-[10px] text-[#8B93A7]">
              {biz.setup_total_amount > 0 ? `Pagado ${mxn(biz.setup_paid_amount)}` : 'Incluido en plan'}
            </p>
          </div>
        </div>
      </div>

      {/* Bank details + Upload receipt */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Landmark className="w-4 h-4 text-[#D8B25A]" />
            <span>1. Datos para transferir (SPEI)</span>
          </h3>

          {!settings.spei_clabe ? (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3.5 text-xs text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Dirección está terminando de configurar la cuenta SPEI. Si ya realizaste tu pago, igual puedes subir tu captura a la derecha.
              </span>
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              <div className="glass-subcard rounded-xl p-3 flex items-center justify-between gap-2">
                <span className="text-[#8B93A7]">Beneficiario</span>
                <strong className="text-white">{settings.beneficiary_name || 'Elévate IA'}</strong>
              </div>
              <div className="glass-subcard rounded-xl p-3 flex items-center justify-between gap-2">
                <span className="text-[#8B93A7]">Banco</span>
                <strong className="text-white">{settings.bank_name || 'SPEI'}</strong>
              </div>
              <div className="glass-subcard rounded-xl p-3 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[#8B93A7] block text-[10.5px]">CLABE Interbancaria</span>
                  <strong className="text-[#F4D584] font-mono tracking-wider text-sm">{settings.spei_clabe}</strong>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyClabe()}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/35 text-[11px] font-bold cursor-pointer"
                >
                  {copiedClabe ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedClabe ? 'Copiada' : 'Copiar'}
                </button>
              </div>
              <div className="glass-subcard rounded-xl p-3 flex items-center justify-between gap-2">
                <span className="text-[#8B93A7]">Concepto sugerido</span>
                <strong className="text-emerald-300 font-mono">{biz.client_folio || biz.name}</strong>
              </div>
            </div>
          )}

          {settings.payment_notes && (
            <p className="text-[11px] text-[#8B93A7] leading-relaxed">{settings.payment_notes}</p>
          )}
        </div>

        <form onSubmit={e => void handleSubmit(e)} className="glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Upload className="w-4 h-4 text-[#D8B25A]" />
            <span>2. Subir captura de comprobante</span>
          </h3>

          {feedback && (
            <div className={`rounded-xl p-3 text-xs border flex items-start gap-2 ${
              feedback.ok
                ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                : 'bg-rose-500/10 border-rose-400/35 text-rose-300'
            }`}>
              {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] text-[#8B93A7] block mb-1">Monto pagado (MXN)</label>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="699"
                className="glass-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8B93A7] block mb-1">Concepto</label>
              <select
                value={appliedTo}
                onChange={e => setAppliedTo(e.target.value as 'balance' | 'setup')}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs"
              >
                <option value="balance" className="bg-[#12141A]">Mensualidad / Balance</option>
                {biz.setup_total_amount > 0 && <option value="setup" className="bg-[#12141A]">Setup inicial</option>}
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] text-[#8B93A7] block mb-1">Clave de rastreo o referencia (opcional)</label>
            <input
              type="text"
              value={referenceCode}
              onChange={e => setReferenceCode(e.target.value)}
              placeholder="Ej. Folio SPEI 483920"
              className="glass-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="text-[11px] text-[#8B93A7] block mb-1">Captura o PDF del comprobante *</label>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-full rounded-xl border border-dashed border-white/20 hover:border-[#D8B25A]/60 bg-white/[0.02] p-3 text-xs text-[#C7CFDF] flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <ImagePlus className="w-4 h-4 text-[#D8B25A]" />
              <span className="truncate">{file ? file.name : 'Seleccionar imagen o PDF (máx. 8 MB)'}</span>
            </button>
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Vista previa de comprobante"
                className="mt-2 max-h-36 rounded-xl border border-white/10 object-contain mx-auto"
              />
            )}
          </div>

          <div>
            <label className="text-[11px] text-[#8B93A7] block mb-1">Notas (opcional)</label>
            <input
              type="text"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Ej. Pago correspondiente a enero"
              className="glass-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            <span>{submitting ? 'Subiendo comprobante…' : 'Enviar comprobante a revisión'}</span>
          </button>
        </form>
      </div>

      {/* History */}
      <div className="glass-card rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#D8B25A]" />
          <span>Historial de comprobantes enviados</span>
        </h3>
        {submissions.length === 0 ? (
          <p className="text-xs text-[#8B93A7] py-4 text-center">Aún no has enviado comprobantes de suscripción.</p>
        ) : (
          <div className="space-y-2">
            {submissions.map(s => (
              <div key={s.id} className="glass-subcard rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <strong className="text-white tabular-nums">{mxn(s.amount)} MXN</strong>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      s.status === 'approved'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                        : s.status === 'rejected'
                          ? 'bg-rose-500/15 text-rose-300 border-rose-400/35'
                          : 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                    }`}>
                      {s.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                      {s.status === 'rejected' && <XCircle className="w-3 h-3" />}
                      {s.status === 'pending_review' && <Clock className="w-3 h-3" />}
                      {s.status === 'approved' ? 'Aprobado' : s.status === 'rejected' ? 'Rechazado' : 'En revisión'}
                    </span>
                    <span className="text-[10.5px] text-[#8B93A7]">{fmtDate(s.created_at)}</span>
                  </div>
                  {s.reference_code && <p className="text-[11px] text-[#9AA3B8] mt-0.5">Ref: {s.reference_code}</p>}
                  {s.rejection_reason && <p className="text-[11px] text-rose-300 mt-0.5">Motivo: {s.rejection_reason}</p>}
                </div>
                <a
                  href={s.receipt_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D8B25A] hover:underline shrink-0"
                >
                  Ver captura <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
          </div>
        )}

        {payments.length > 0 && (
          <div className="pt-3 border-t border-white/[0.06] space-y-2">
            <p className="text-[11px] font-bold text-[#8B93A7] uppercase tracking-wider">Pagos acreditados</p>
            {payments.slice(0, 6).map(p => (
              <div key={p.id} className="flex items-center justify-between text-xs py-1 border-b border-white/[0.04] last:border-b-0">
                <span className="text-[#C7CFDF]">
                  {p.applied_to === 'setup' ? 'Setup inicial' : 'Mensualidad / Balance'} · {fmtDate(p.created_at)}
                </span>
                <strong className="text-emerald-400 tabular-nums">{mxn(p.amount)} MXN</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
