-- Migration: Return / Retouch reminders per service + B2C client soft-hide appointments
-- Does NOT modify services.renewal_cycle_days (reserved for Dary Lashes 90-day renewal eligibility RPC).

-- 1. Per-service return/retouch reminder interval (days)
-- Semantics:
--   NULL = fallback to client_profiles.retouch_cycle_days
--   0    = disabled for this service
--   > 0  = automatically remind client after N days since completed visit
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS return_reminder_days INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'services_return_reminder_days_nonneg'
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT services_return_reminder_days_nonneg
      CHECK (return_reminder_days IS NULL OR return_reminder_days >= 0);
  END IF;
END $$;

-- 2. Return reminder tracking + client soft-hide on appointments
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS retouch_reminder_sent BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS client_hidden_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_appointments_retouch_due
  ON public.appointments (business_id, appointment_date)
  WHERE status = 'completada' AND retouch_reminder_sent = false;

-- 3. Track last return reminder sent per client profile
ALTER TABLE public.client_profiles
  ADD COLUMN IF NOT EXISTS last_retouch_reminder_at TIMESTAMPTZ;

-- 4. Secure RPC for B2C clients to hide/restore finished or cancelled appointments
-- Never hard-deletes rows so accounting, visit counts, retouch eligibility and reminders stay intact.
CREATE OR REPLACE FUNCTION public.set_client_appointment_hidden(
  p_appointment_id uuid,
  p_hidden boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Debes iniciar sesión para administrar tu historial.');
  END IF;

  SELECT user_id, status
    INTO v_owner, v_status
  FROM public.appointments
  WHERE id = p_appointment_id;

  IF NOT FOUND OR v_owner IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Cita no encontrada.');
  END IF;

  IF p_hidden IS TRUE AND v_status NOT IN ('completada', 'cancelada', 'no_show') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Solo puedes ocultar citas finalizadas o canceladas. Si tu cita sigue activa, cancélala primero.'
    );
  END IF;

  UPDATE public.appointments
     SET client_hidden_at = CASE WHEN p_hidden THEN NOW() ELSE NULL END
   WHERE id = p_appointment_id
     AND user_id = v_uid;

  RETURN jsonb_build_object('ok', true, 'hidden', COALESCE(p_hidden, false));
END;
$$;

REVOKE ALL ON FUNCTION public.set_client_appointment_hidden(uuid, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.set_client_appointment_hidden(uuid, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_client_appointment_hidden(uuid, boolean) TO authenticated;
