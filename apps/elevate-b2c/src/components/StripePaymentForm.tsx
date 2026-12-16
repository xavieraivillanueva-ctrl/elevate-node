import React, { useState } from 'react'
import { CardElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { Loader2, CreditCard, ShieldCheck, Zap, Lock } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { translateUserError } from '../lib/uiUtils'
import type { PaymentCaptureMode, SavedCard } from '../types'

interface StripePaymentFormProps {
  amount: number
  clientName: string
  clientEmail: string
  appointmentDetails: any
  captureModePreview: 'manual' | 'automatic'
  savedCards?: SavedCard[]
  isAuthenticated?: boolean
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
  isAuthenticated = false,
  onSuccess,
  onError,
  isSubmitting,
}) => {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [selectedCardId, setSelectedCardId] = useState<string>(() => savedCards[0]?.id || 'new')
  const [saveCard, setSaveCard] = useState(isAuthenticated)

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
      const { data: sessionData } = await supabase.auth.getSession()
      const bearer = sessionData?.session?.access_token || supabaseAnonKey

      const res = await fetch(`${supabaseUrl}/functions/v1/create-payment-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseAnonKey,
          'Authorization': `Bearer ${bearer}`,
        },
        body: JSON.stringify({
          amount,
          currency: 'mxn',
          appointmentDetails,
          saveCard: isAuthenticated && !usingSavedCard && saveCard,
          savedPaymentMethodId: usingSavedCard ? selectedCardId : undefined,
        }),
      })

      const data = await res.json()

      if (!res.ok || data.error) {
        throw new Error(translateUserError(data.error, 'No se pudo iniciar el pago con tarjeta.'))
      }

      const actualCaptureMode: PaymentCaptureMode = data.captureMethod === 'manual' ? 'manual' : 'automatic'

      if (usingSavedCard) {
        if (data.status === 'succeeded' || data.status === 'requires_capture') {
          onSuccess(data.paymentIntentId, actualCaptureMode)
          return
        }
        if (stripe && data.clientSecret) {
          const { error: confirmErr, paymentIntent } = await stripe.confirmCardPayment(data.clientSecret)
          if (confirmErr) throw new Error(translateUserError(confirmErr.message, 'El pago fue rechazado.'))
          if (paymentIntent && (paymentIntent.status === 'succeeded' || paymentIntent.status === 'requires_capture')) {
            onSuccess(paymentIntent.id, actualCaptureMode)
            return
          }
        }
        throw new Error('Tu banco solicitó verificación adicional para esta tarjeta.')
      }

      const cardElement = elements?.getElement(CardElement)
      if (!cardElement || !stripe) throw new Error('Ingresa los datos de tu tarjeta para continuar.')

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
        throw new Error(translateUserError(stripeError.message, 'Tu tarjeta fue rechazada. Verifica los datos.'))
      }

      if (paymentIntent && (paymentIntent.status === 'succeeded' || paymentIntent.status === 'requires_capture')) {
        onSuccess(paymentIntent.id, actualCaptureMode)
      } else {
        throw new Error('No pudimos confirmar el pago. Intenta nuevamente.')
      }
    } catch (err: any) {
      onError(translateUserError(err?.message, 'Ocurrió un problema al procesar tu pago.'))
    } finally {
      setProcessing(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div className={`rounded-2xl border p-3.5 text-xs flex items-start gap-2.5 ${
        captureModePreview === 'manual'
          ? 'bg-sky-50/90 border-sky-200 text-sky-950'
          : 'bg-emerald-50/90 border-emerald-200 text-emerald-950'
      }`}>
        {captureModePreview === 'manual' ? (
          <Lock className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
        ) : (
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
        )}
        <div>
          <p className="font-bold">
            {captureModePreview === 'manual'
              ? 'Respaldo temporal hasta tu llegada (cita en los próximos 5 días)'
              : 'Cargo inmediato para asegurar tu fecha'}
          </p>
          <p className="text-[11px] opacity-85 mt-0.5 leading-snug">
            {captureModePreview === 'manual'
              ? `Tu banco solo retiene temporalmente $${amount.toLocaleString()} MXN. Si cancelas dentro del plazo permitido, la retención se libera de inmediato.`
              : `Se realizará el cargo de $${amount.toLocaleString()} MXN para confirmar y apartar tu horario sin vencimientos bancarios.`}
          </p>
        </div>
      </div>

      {savedCards.length > 0 && (
        <div className="glass-card-light rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-bold text-[#0A1628] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#C89624]" />
            <span>Tarjetas guardadas</span>
          </p>
          <div className="space-y-2">
            {savedCards.map(card => (
              <label
                key={card.id}
                className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition ${
                  selectedCardId === card.id
                    ? 'border-[#0A1628] bg-[#0A1628]/[0.04]'
                    : 'border-[#0A1628]/10 bg-white/60'
                }`}
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-[#0A1628]">
                  <input
                    type="radio"
                    name="savedCard"
                    checked={selectedCardId === card.id}
                    onChange={() => setSelectedCardId(card.id)}
                    className="accent-[#0A1628]"
                  />
                  <CreditCard className="w-4 h-4 text-[#C89624]" />
                  <span className="uppercase">{card.brand}</span>
                  <span>•••• {card.last4}</span>
                  <span className="text-[10px] text-[#5C6D85] font-normal">
                    ({String(card.expMonth).padStart(2, '0')}/{String(card.expYear).slice(-2)})
                  </span>
                </span>
                {selectedCardId === card.id && (
                  <span className="text-[10px] font-bold text-[#9E7312]">Pago rápido</span>
                )}
              </label>
            ))}

            <label
              className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer transition text-xs font-semibold text-[#0A1628] ${
                selectedCardId === 'new'
                  ? 'border-[#0A1628] bg-[#0A1628]/[0.04]'
                  : 'border-[#0A1628]/10 bg-white/60'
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

      {!usingSavedCard && (
        <div className="glass-card-light rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-[#132238]">
              Tarjeta de crédito o débito
            </p>
            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
              <Lock className="w-2.5 h-2.5" /> Pago seguro
            </span>
          </div>
          <div className="glass-input-light rounded-xl p-3">
            <CardElement
              options={{
                style: {
                  base: {
                    fontSize: '14px',
                    color: '#0A1628',
                    '::placeholder': { color: '#8E9DB3' },
                  },
                  invalid: { color: '#E11D48' },
                },
              }}
            />
          </div>
          {isAuthenticated && (
            <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveCard}
                onChange={e => setSaveCard(e.target.checked)}
                className="mt-0.5 accent-[#0A1628]"
              />
              <span className="text-[11px] text-[#132238] font-medium leading-snug">
                Guardar esta tarjeta para agilizar mis próximas reservas
              </span>
            </label>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={(!usingSavedCard && !stripe) || processing || isSubmitting}
        className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
      >
        {processing || isSubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" /> Procesando pago...
          </>
        ) : usingSavedCard && chosenSavedCard ? (
          <>
            <Zap className="w-4 h-4" />
            <span>Pagar ${amount.toLocaleString()} MXN con {chosenSavedCard.brand.toUpperCase()} •••• {chosenSavedCard.last4}</span>
          </>
        ) : (
          <>
            <Lock className="w-4 h-4" />
            <span>Confirmar y reservar cita (${amount.toLocaleString()} MXN)</span>
          </>
        )}
      </button>
    </form>
  )
}
