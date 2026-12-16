import React, { useState } from 'react'
import { CardElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { Loader2, CreditCard, ShieldCheck, Zap, Lock } from 'lucide-react'
import type { PaymentCaptureMode, SavedCard } from '../types'

interface StripePaymentFormProps {
  amount: number
  clientName: string
  clientEmail: string
  appointmentDetails: any
  captureModePreview: 'manual' | 'automatic'
  savedCards?: SavedCard[]
  onSuccess: (paymentIntentId: string, captureMode: PaymentCaptureMode) => void
  onError: (error: string) => void
  isSubmitting: boolean
}

export const StripePaymentForm: React.FC<StripePaymentFormProps> = ({
  amount,
  clientName,
  clientEmail,
  appointmentDetails,
  captureModePreview,
  savedCards = [],
  onSuccess,
  onError,
  isSubmitting,
}) => {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [selectedCardId, setSelectedCardId] = useState<string>(() => savedCards[0]?.id || 'new')
  const [saveCard, setSaveCard] = useState(true)

  const usingSavedCard = selectedCardId !== 'new' && savedCards.some(c => c.id === selectedCardId)
  const chosenSavedCard = savedCards.find(c => c.id === selectedCardId)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!usingSavedCard && (!stripe || !elements)) {
      return
    }

    setProcessing(true)

    try {
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
      const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

      const res = await fetch(`${supabaseUrl}/functions/v1/create-payment-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseAnonKey,
          'Authorization': `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({
          amount,
          currency: 'mxn',
          appointmentDetails,
          saveCard: !usingSavedCard && saveCard,
          savedPaymentMethodId: usingSavedCard ? selectedCardId : undefined,
        }),
      })

      const data = await res.json()

      if (!res.ok || data.error) {
        throw new Error(data.error || 'Error al inicializar la pasarela de pago')
      }

      const actualCaptureMode: PaymentCaptureMode = data.captureMethod === 'manual' ? 'manual' : 'automatic'

      if (usingSavedCard) {
        if (data.status === 'succeeded' || data.status === 'requires_capture') {
          onSuccess(data.paymentIntentId, actualCaptureMode)
          return
        }
        if (stripe && data.clientSecret) {
          const { error: confirmErr, paymentIntent } = await stripe.confirmCardPayment(data.clientSecret)
          if (confirmErr) throw new Error(confirmErr.message || 'Pago rechazado')
          if (paymentIntent && (paymentIntent.status === 'succeeded' || paymentIntent.status === 'requires_capture')) {
            onSuccess(paymentIntent.id, actualCaptureMode)
            return
          }
        }
        throw new Error('Se requiere verificación adicional de la tarjeta guardada')
      }

      const cardElement = elements?.getElement(CardElement)
      if (!cardElement || !stripe) throw new Error('No se encontró el elemento de tarjeta')

      const { error: stripeError, paymentIntent } = await stripe.confirmCardPayment(
        data.clientSecret,
        {
          payment_method: {
            card: cardElement,
            billing_details: {
              name: clientName,
              email: clientEmail || undefined,
            },
          },
        }
      )

      if (stripeError) {
        throw new Error(stripeError.message || 'El pago fue rechazado')
      }

      if (paymentIntent && (paymentIntent.status === 'succeeded' || paymentIntent.status === 'requires_capture')) {
        onSuccess(paymentIntent.id, actualCaptureMode)
      } else {
        throw new Error('Estado de pago no confirmado')
      }
    } catch (err: any) {
      onError(err.message || 'Ocurrió un error inesperado al procesar el pago')
    } finally {
      setProcessing(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      {/* Aviso claro de Captura Híbrida (<= 5 días congelado vs > 5 días inmediato) */}
      <div className={`rounded-2xl border p-3.5 text-xs flex items-start gap-2.5 ${
        captureModePreview === 'manual'
          ? 'bg-cyan-50 border-cyan-200 text-cyan-950'
          : 'bg-emerald-50 border-emerald-200 text-emerald-950'
      }`}>
        {captureModePreview === 'manual' ? (
          <Lock className="w-4 h-4 text-cyan-700 shrink-0 mt-0.5" />
        ) : (
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
        )}
        <div>
          <p className="font-black">
            {captureModePreview === 'manual'
              ? 'Fondos congelados hasta tu llegada (Cita ≤ 5 días)'
              : 'Cobro inmediato para asegurar tu fecha (Cita > 5 días)'}
          </p>
          <p className="text-[11px] opacity-85 mt-0.5 leading-snug">
            {captureModePreview === 'manual'
              ? 'Tu banco solo retiene temporalmente los $215 MXN. El cobro se libera al instante si cancelas >24h antes, o se aplica al confirmar tu llegada en el estudio.'
              : 'Para citas con más de 5 días de anticipación realizamos el cargo inmediato para blindar tu horario sin vencimientos bancarios.'}
          </p>
        </div>
      </div>

      {/* Pago en 1 Toque (si tiene tarjetas guardadas) */}
      {savedCards.length > 0 && (
        <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-2.5">
          <p className="text-xs font-black text-[#0A1628] uppercase tracking-wider flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#D4A017]" />
            <span>Pago en 1 Toque (Tarjeta Guardada)</span>
          </p>
          <div className="space-y-2">
            {savedCards.map(card => (
              <label
                key={card.id}
                className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition ${
                  selectedCardId === card.id
                    ? 'border-[#0A1628] bg-[#0A1628]/5'
                    : 'border-[#E2E6EC] bg-[#F8F9FB]'
                }`}
              >
                <span className="flex items-center gap-2.5 text-xs font-bold text-[#0A1628]">
                  <input
                    type="radio"
                    name="savedCard"
                    checked={selectedCardId === card.id}
                    onChange={() => setSelectedCardId(card.id)}
                    className="accent-[#0A1628]"
                  />
                  <CreditCard className="w-4 h-4 text-[#D4A017]" />
                  <span className="uppercase">{card.brand}</span>
                  <span>•••• {card.last4}</span>
                  <span className="text-[10px] text-[#6B7B8F] font-normal">
                    ({String(card.expMonth).padStart(2, '0')}/{String(card.expYear).slice(-2)})
                  </span>
                </span>
                {selectedCardId === card.id && (
                  <span className="text-[10px] font-black text-[#D4A017]">1 toque</span>
                )}
              </label>
            ))}

            <label
              className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer transition text-xs font-bold text-[#0A1628] ${
                selectedCardId === 'new'
                  ? 'border-[#0A1628] bg-[#0A1628]/5'
                  : 'border-[#E2E6EC] bg-[#F8F9FB]'
              }`}
            >
              <input
                type="radio"
                name="savedCard"
                checked={selectedCardId === 'new'}
                onChange={() => setSelectedCardId('new')}
                className="accent-[#0A1628]"
              />
              <span>Usar otra tarjeta de crédito o débito</span>
            </label>
          </div>
        </div>
      )}

      {/* Formulario Nueva Tarjeta */}
      {!usingSavedCard && (
        <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-black text-[#6B7B8F] uppercase tracking-wider">
              Nueva Tarjeta de Crédito / Débito
            </p>
            <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded">
              Stripe Secure
            </span>
          </div>
          <div className="bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl p-3 focus-within:border-[#0A1628] transition">
            <CardElement
              options={{
                style: {
                  base: {
                    fontSize: '14px',
                    color: '#0A1628',
                    '::placeholder': { color: '#A0ADB8' },
                  },
                  invalid: { color: '#EF4444' },
                },
              }}
            />
          </div>
          <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveCard}
              onChange={e => setSaveCard(e.target.checked)}
              className="mt-0.5 accent-[#0A1628]"
            />
            <span className="text-[11px] text-[#0A1628] font-semibold leading-snug">
              Guardar mi tarjeta de forma segura para pagar en 1 toque en mis próximas citas
            </span>
          </label>
        </div>
      )}

      <button
        type="submit"
        disabled={(!usingSavedCard && !stripe) || processing || isSubmitting}
        className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {processing || isSubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" /> Procesando pago con Stripe...
          </>
        ) : usingSavedCard && chosenSavedCard ? (
          <>⚡ {chosenSavedCard.brand.toUpperCase()} •••• {chosenSavedCard.last4} — Pagar ${amount.toLocaleString()} en 1 toque →</>
        ) : (
          <>🔒 {captureModePreview === 'manual' ? 'Congelar e Inscribir Cita' : 'Pagar e Inscribir Cita'} (${amount.toLocaleString()} MXN) →</>
        )}
      </button>
    </form>
  )
}
