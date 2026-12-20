-- C3.6: Lock down sensitive PIN and device token columns on businesses and staff_specialists.
-- In PostgreSQL, column-level REVOKE SELECT does not subtract from a table-level GRANT SELECT,
-- so we revoke table-level SELECT and explicitly re-grant SELECT on non-sensitive columns only.

REVOKE SELECT ON public.businesses FROM anon, authenticated;
GRANT SELECT (
  id, name, slug, type, subtitle, address, schedule, is_open, clabe_payout,
  theme_config, created_at, updated_at, working_hours, allow_pay_at_venue,
  deposit_type, deposit_value, cancellation_window_hours, booking_fee_amount,
  booking_fee_payer, maintenance_plan, maintenance_fee_per_booking,
  monthly_fixed_fee, setup_total_amount, setup_paid_amount,
  setup_installment_per_booking, min_advance_booking_hours,
  max_advance_booking_days, noshow_grace_minutes, spei_enabled,
  spei_bank_name, spei_clabe, spei_beneficiary, platform_balance_due,
  card_enabled, spei_hold_minutes, latitude, longitude, maps_url, city,
  archived_at, enabled_modules, owner_pin_configured, platform_suspended
) ON public.businesses TO anon, authenticated;

REVOKE SELECT ON public.staff_specialists FROM anon, authenticated;
GRANT SELECT (
  id, business_id, name, role, avatar_url, status, retention_rate,
  avg_duration_minutes, created_at, qr_claimed, is_online, is_active, last_seen_at
) ON public.staff_specialists TO anon, authenticated;
