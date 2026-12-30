-- Migration: Business-level master switch & standard default days for automated return/retouch reminders
-- Does NOT modify services.renewal_cycle_days (reserved for Dary Lashes 90-day renewal eligibility RPC).

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS auto_return_reminders_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS default_return_reminder_days INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'businesses_default_return_reminder_days_pos'
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_default_return_reminder_days_pos
      CHECK (default_return_reminder_days IS NULL OR default_return_reminder_days >= 1);
  END IF;
END $$;
