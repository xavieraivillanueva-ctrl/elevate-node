-- ==============================================================================
-- ORDEN C3.3 — DESPACHO WEB PUSH EN TIEMPO REAL DESDE public.notifications
-- Dispara Edge Function dispatch-notification-push vía pg_net + Vault
-- ==============================================================================

ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS push_dispatched BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.dispatch_notification_push_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, vault
AS $$
DECLARE
    v_secret TEXT;
    v_base_url TEXT;
BEGIN
    SELECT decrypted_secret
    INTO v_secret
    FROM vault.decrypted_secrets
    WHERE name = 'push_dispatch_secret'
    LIMIT 1;

    SELECT decrypted_secret
    INTO v_base_url
    FROM vault.decrypted_secrets
    WHERE name = 'supabase_project_url'
    LIMIT 1;

    v_base_url := COALESCE(NULLIF(trim(v_base_url), ''), 'https://ajwzthchhbbznmwbkzqq.supabase.co');

    IF v_secret IS NOT NULL AND length(v_secret) >= 16 THEN
        BEGIN
            PERFORM net.http_post(
                url := v_base_url || '/functions/v1/dispatch-notification-push',
                headers := jsonb_build_object(
                    'Content-Type', 'application/json',
                    'x-push-secret', v_secret
                ),
                body := jsonb_build_object(
                    'notification_id', NEW.id,
                    'recipient_role', NEW.recipient_role,
                    'recipient_user_id', NEW.recipient_user_id,
                    'recipient_phone', NEW.recipient_phone,
                    'business_id', NEW.business_id,
                    'appointment_id', NEW.appointment_id,
                    'type', NEW.type,
                    'title', NEW.title,
                    'body', NEW.body,
                    'action_url', NEW.action_url
                ),
                timeout_milliseconds := 5000
            );
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'dispatch_notification_push_trigger failed: %', SQLERRM;
        END;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_notification_push ON public.notifications;
CREATE TRIGGER trg_dispatch_notification_push
    AFTER INSERT ON public.notifications
    FOR EACH ROW
    WHEN (NEW.push_dispatched = false)
    EXECUTE FUNCTION public.dispatch_notification_push_trigger();
