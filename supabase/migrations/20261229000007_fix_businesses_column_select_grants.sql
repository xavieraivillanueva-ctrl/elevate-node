-- Restore column-level SELECT grants on public.businesses for columns added after
-- 20261220000004_c3_6_revoke_public_pin_columns.sql while keeping owner_pin strictly revoked.
GRANT SELECT (
  auto_return_reminders_enabled,
  default_return_reminder_days,
  deposit_new_clients_only
) ON public.businesses TO authenticated;

GRANT SELECT (
  deposit_new_clients_only
) ON public.businesses TO anon;
