-- Migration #36: CEO support/pilot/draft/error events table + 'ceo' role in push_subscriptions
CREATE TABLE IF NOT EXISTS public.elevate_support_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL CHECK (event_type IN ('support_request', 'pilot_request', 'new_partner_draft', 'client_error')),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'error', 'critical')),
  source_app TEXT NOT NULL DEFAULT 'b2b' CHECK (source_app IN ('b2b', 'b2c', 'dashboard', 'system')),
  business_id UUID NULL REFERENCES public.businesses(id) ON DELETE SET NULL,
  business_folio TEXT NULL,
  business_name TEXT NULL,
  vertical_key TEXT NULL,
  reporter_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reporter_email TEXT NULL,
  reporter_phone TEXT NULL,
  section TEXT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  ceo_notes TEXT NULL,
  email_dispatched BOOLEAN NOT NULL DEFAULT false,
  push_dispatched BOOLEAN NOT NULL DEFAULT false,
  resolved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_elevate_support_events_status_created
  ON public.elevate_support_events (status, created_at DESC);

ALTER TABLE public.elevate_support_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS elevate_support_events_ceo_all ON public.elevate_support_events;
CREATE POLICY elevate_support_events_ceo_all
  ON public.elevate_support_events
  FOR ALL
  TO authenticated
  USING (public.is_platform_ceo())
  WITH CHECK (public.is_platform_ceo());

DROP POLICY IF EXISTS elevate_support_events_own_select ON public.elevate_support_events;
CREATE POLICY elevate_support_events_own_select
  ON public.elevate_support_events
  FOR SELECT
  TO authenticated
  USING (
    reporter_user_id = auth.uid()
    OR (business_id IS NOT NULL AND public.is_business_owner(business_id))
  );

REVOKE INSERT, UPDATE, DELETE ON public.elevate_support_events FROM PUBLIC, anon;

-- Extend push_subscriptions to allow role = 'ceo'
ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_role_check;

ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT push_subscriptions_role_check
  CHECK (role = ANY (ARRAY['client'::text, 'business'::text, 'ceo'::text]));

DROP POLICY IF EXISTS push_subscriptions_own_manage ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own_manage
  ON public.push_subscriptions
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    (auth.uid() = user_id)
    AND (
      ((role = 'client'::text) AND (business_id IS NULL))
      OR ((role = 'business'::text) AND (business_id IS NOT NULL) AND public.is_business_member(business_id))
      OR ((role = 'ceo'::text) AND (business_id IS NULL) AND public.is_platform_ceo())
    )
  );

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.elevate_support_events;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
