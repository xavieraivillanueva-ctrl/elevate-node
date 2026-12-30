-- Recalculate active confirmed/in_progress appointments whenever CEO updates a business billing plan.
CREATE OR REPLACE FUNCTION public.ceo_update_business_billing(
  p_business_id uuid,
  p_maintenance_plan text,
  p_maintenance_fee_per_booking numeric,
  p_monthly_fixed_fee numeric,
  p_setup_total_amount numeric,
  p_setup_installment_per_booking numeric,
  p_booking_fee_amount numeric,
  p_booking_fee_payer text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_plan TEXT;
  v_setup_total NUMERIC(10,2);
  v_maint_fee NUMERIC(10,2);
  v_setup_inst NUMERIC(10,2);
  v_setup_paid NUMERIC(10,2);
  v_effective_maint NUMERIC(10,2);
  v_effective_setup NUMERIC(10,2);
  v_recalculated_count INT := 0;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_maintenance_plan NOT IN ('flexible', 'monthly', 'fixed', 'hybrid') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_plan');
  END IF;
  IF p_booking_fee_payer NOT IN ('client', 'business') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_fee_payer');
  END IF;

  v_plan := CASE
    WHEN p_maintenance_plan = 'monthly' THEN 'fixed'
    WHEN p_maintenance_plan = 'hybrid' THEN 'flexible'
    ELSE p_maintenance_plan
  END;

  v_setup_total := GREATEST(0, COALESCE(p_setup_total_amount, 0));
  v_maint_fee := GREATEST(0, COALESCE(p_maintenance_fee_per_booking, 0));
  v_setup_inst := GREATEST(0, COALESCE(p_setup_installment_per_booking, 0));

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses SET
    maintenance_plan = v_plan,
    maintenance_fee_per_booking = v_maint_fee,
    monthly_fixed_fee = GREATEST(0, COALESCE(p_monthly_fixed_fee, 0)),
    setup_total_amount = v_setup_total,
    setup_paid_amount = LEAST(COALESCE(setup_paid_amount, 0), v_setup_total),
    setup_installment_per_booking = v_setup_inst,
    booking_fee_amount = GREATEST(0, COALESCE(p_booking_fee_amount, 0)),
    booking_fee_payer = p_booking_fee_payer,
    updated_at = NOW()
  WHERE id = p_business_id
  RETURNING setup_paid_amount INTO v_setup_paid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_effective_maint := CASE WHEN v_plan = 'flexible' THEN v_maint_fee ELSE 0.00 END;
  v_effective_setup := CASE
    WHEN GREATEST(v_setup_total - COALESCE(v_setup_paid, 0), 0) > 0
    THEN LEAST(v_setup_inst, GREATEST(v_setup_total - COALESCE(v_setup_paid, 0), 0))
    ELSE 0.00
  END;

  UPDATE public.appointments
  SET
    business_maintenance_fee = v_effective_maint,
    business_setup_installment = v_effective_setup,
    business_net_deposit = GREATEST(0.00, COALESCE(deposit_paid_amount, 0.00) - v_effective_maint - v_effective_setup)
  WHERE business_id = p_business_id
    AND status IN ('confirmada', 'en_curso')
    AND payment_status IN ('pagado', 'captured', 'spei_confirmed');

  GET DIAGNOSTICS v_recalculated_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'business_id', p_business_id,
    'maintenance_plan', v_plan,
    'recalculated_appointments', v_recalculated_count
  );
END;
$function$;
