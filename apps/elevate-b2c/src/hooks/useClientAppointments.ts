import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { ExtendedPaymentStatus } from '../types'
import { translateUserError } from '../lib/uiUtils'

export interface ClientAppointment {
  id: string
  businessId: string
  businessName: string
  serviceName: string
  specialistName: string
  appointmentDate: string
  timeSlot: string
  totalPrice: number
  depositPaidAmount: number
  serviceFeeAmount?: number
  remainingBalance: number
  manageToken?: string
  paymentStatus: ExtendedPaymentStatus
  status: 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show'
  createdAt: string
}

export function useClientAppointments() {
  const [appointments, setAppointments] = useState<ClientAppointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchAppointments = async () => {
    setLoading(true)
    setError(null)

    try {
      const { data: apptsData, error: apptsError } = await supabase
        .from('appointments')
        .select(`
          id,
          business_id,
          service_id,
          specialist_id,
          appointment_date,
          time_slot,
          total_price,
          deposit_paid_amount,
          remaining_balance,
          manage_token,
          payment_status,
          status,
          created_at,
          businesses ( name ),
          services ( name ),
          staff_specialists ( name )
        `)
        .order('appointment_date', { ascending: false })

      if (apptsError) throw apptsError

      if (apptsData) {
        const mapped: ClientAppointment[] = apptsData.map((a: any) => ({
          id: a.id,
          businessId: a.business_id,
          businessName: a.businesses?.name || 'Negocio',
          serviceName: a.services?.name || 'Servicio',
          specialistName: a.staff_specialists?.name || 'Especialista',
          appointmentDate: a.appointment_date,
          timeSlot: a.time_slot,
          totalPrice: Number(a.total_price || 0),
          depositPaidAmount: Number(a.deposit_paid_amount || 0),
          remainingBalance: Number(a.remaining_balance || 0),
          manageToken: a.manage_token || undefined,
          paymentStatus: a.payment_status || 'en_local',
          status: a.status || 'confirmada',
          createdAt: a.created_at,
        }))
        setAppointments(mapped)
      }
    } catch (err: any) {
      console.error('Error al cargar citas del cliente:', err)
      setError(translateUserError(err?.message, 'No pudimos cargar tus citas.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAppointments()
  }, [])

  return {
    appointments,
    loading,
    error,
    refetch: fetchAppointments,
  }
}
