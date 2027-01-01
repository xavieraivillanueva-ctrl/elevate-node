import React, { useState } from 'react'
import { CardElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { Loader2, ShieldCheck, Lock } from 'lucide-react'
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase'
import { reportPaymentError } from '../lib/elevateTelemetry'
import { translateUserError } from '../lib/uiUtils'
import type { PaymentCaptureMode } from '../types'

interface StripePaymentFormProps {
  amount: number
  clientName: string
  clientEmail: string
  appointmentDetails: any
  captureModePreview: 'manual' | 'automatic'
  onPreparePayment?: () => Promise<{ ok: boolean; promoVerification?: any; promoApplication?: any }>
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
  onPreparePayment,
  onSuccess,
  onError,
  isSubmitting,
}) => {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)

  // Tarjetas guardadas suspendidas: no se persisten ni reutilizan métodos de pago.
  const saveCard = false
  const usingSavedCard = false

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!stripe || !elements) {
      return
    }

    const cleanName = clientName.trim()
    const cleanPhone = String(appointmentDetails?.clientPhone || '').replace(/\D/g, '')
    if (cleanName.length < 2) {
      onError('Por favor ingresa tu nombre completo antes de pagar.')
      return
    }
    if (cleanPhone.length < 10) {
      onError('Ingresa un número de teléfono válido (10 dígitos).')
      return
    }

    setProcessing(true)

    try {
      let preparedAppointmentDetails = appointmentDetails
      if (onPreparePayment) {
        const prep = await onPreparePayment()
        if (!prep?.ok) {
          setProcessing(false)
          return
        }
        preparedAppointmentDetails = {
          ...appointmentDetails,
          promoVerification: prep.promoVerification ?? appointmentDetails?.promoVerification,
          promoApplication: prep.promoApplication ?? appointmentDetails?.promoApplication,
        }
      }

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
          appointmentDetails: preparedAppointmentDetails,
          saveCard,
        }),
      })

      let data: any = {}
      try {
        data = await res.json()
      } catch {
        throw new Error('Respuesta inesperada del servidor de pagos. Intenta nuevamente.')
      }

      if (!res.ok || data?.error) {
        reportPaymentError({
          stage: 'create_payment_intent',
          paymentMethod: 'stripe_card',
          amount,
          businessId: appointmentDetails?.businessId || null,
          errorMessage: String(data?.error || `HTTP ${res.status}`),
          errorCode: String(res.status),
        })
        throw new Error(translateUserError(data?.error, 'No se pudo iniciar el pago con tarjeta.'))
      }

      const actualCaptureMode: PaymentCaptureMode = data.captureMethod === 'manual' ? 'manual' : 'automatic'

      const cardElement = elements.getElement(CardElement)
      if (!cardElement) throw new Error('Ingresa los datos de tu tarjeta para continuar.')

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
        reportPaymentError({
          stage: 'confirm_card_payment',
          paymentMethod: 'stripe_card',
          amount,
          businessId: appointmentDetails?.businessId || null,
          errorMessage: stripeError.message || 'Tarjeta rechazada',
          errorCode: (stripeError as any).decline_code || stripeError.code || null,
        })
        throw new Error(translateUserError(stripeError.message, 'Tu tarjeta fue rechazada. Verifica los datos.'))
      }

      if (paymentIntent && (paymentIntent.status === 'succeeded' || paymentIntent.status === 'requires_capture')) {
        onSuccess(paymentIntent.id, actualCaptureMode)
      } else {
        reportPaymentError({
          stage: 'unexpected_intent_status',
          paymentMethod: 'stripe_card',
          amount,
          businessId: appointmentDetails?.businessId || null,
          errorMessage: `Estado inesperado de PaymentIntent: ${paymentIntent?.status || 'null'}`,
          errorCode: paymentIntent?.status || 'unknown',
        })
        throw new Error('No pudimos confirmar el pago. Intenta nuevamente.')
      }
    } catch (err: any) {
      reportPaymentError({
        stage: 'stripe_form_catch',
        paymentMethod: 'stripe_card',
        amount,
        businessId: appointmentDetails?.businessId || null,
        errorMessage: err?.message || 'Error procesando pago con tarjeta',
      })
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

      <div className="glass-card-light rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold text-[#132238]">
            Tarjeta de crédito o débito
          </p>
          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
            <Lock className="w-2.5 h-2.5" /> Pago único seguro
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
        <p className="text-[10px] text-[#5C6D85]">
          Por seguridad y privacidad, Elevate Node no almacena los datos de tu tarjeta.
        </p>
      </div>

      <button
        type="submit"
        disabled={(!usingSavedCard && !stripe) || processing || isSubmitting}
        className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
      >
        {processing || isSubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" /> Procesando pago...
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
