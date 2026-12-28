-- Apply after 012. Removing a QR retains its token tombstone and audit history.
BEGIN;
ALTER TABLE public.location_qr_codes ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.location_qr_history DROP CONSTRAINT IF EXISTS location_qr_history_action_check;
ALTER TABLE public.location_qr_history ADD CONSTRAINT location_qr_history_action_check
  CHECK (action IN ('created','updated','revoked','replaced','reactivated','auto_revoked_room_changed','deleted'));

CREATE OR REPLACE FUNCTION public.app_admin_delete_location_qr(p_qr_id TEXT,p_reason TEXT DEFAULT '')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.location_qr_codes; why TEXT:=coalesce(nullif(trim(p_reason),''),'Admin removed QR');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO q FROM public.location_qr_codes WHERE id=p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF q.deleted_at IS NOT NULL THEN RETURN; END IF;
  UPDATE public.location_qr_codes SET deleted_at=now(),
    status=CASE WHEN status='replaced' THEN 'replaced' ELSE 'revoked' END,
    revoked_at=coalesce(revoked_at,now()),revoked_by=auth.uid(),revoke_reason=why,updated_at=now()
    WHERE id=q.id;
  PERFORM public.app_log_qr_history(q.id,q.branch_id,'deleted','admin',why);
  PERFORM public.app_audit('admin','delete_location_qr','location_qr_code',q.id,to_jsonb(q),jsonb_build_object('deleted_at',now()),why);
END $$;
REVOKE ALL ON FUNCTION public.app_admin_delete_location_qr(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_delete_location_qr(TEXT,TEXT) TO authenticated;

-- Keep the existing lifecycle implementations and block revival of a removed sticker.
DO $$ BEGIN
  IF to_regprocedure('public.app_admin_replace_location_qr_retained(text,text)') IS NULL THEN
    ALTER FUNCTION public.app_admin_replace_location_qr(TEXT,TEXT) RENAME TO app_admin_replace_location_qr_retained;
  END IF;
  IF to_regprocedure('public.app_admin_reactivate_location_qr_retained(text,text)') IS NULL THEN
    ALTER FUNCTION public.app_admin_reactivate_location_qr(TEXT,TEXT) RENAME TO app_admin_reactivate_location_qr_retained;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_admin_replace_location_qr_retained(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.app_admin_reactivate_location_qr_retained(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.app_admin_replace_location_qr(p_qr_id TEXT,p_reason TEXT DEFAULT '')
RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.location_qr_codes;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO q FROM public.location_qr_codes WHERE id=p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF q.deleted_at IS NOT NULL OR q.status='replaced' OR q.replaced_by_id IS NOT NULL THEN PERFORM public.app_fail('ACTION_NOT_ALLOWED'); END IF;
  RETURN public.app_admin_replace_location_qr_retained(p_qr_id,p_reason);
END $$;
CREATE OR REPLACE FUNCTION public.app_admin_reactivate_location_qr(p_qr_id TEXT,p_reason TEXT DEFAULT '')
RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.location_qr_codes;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO q FROM public.location_qr_codes WHERE id=p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF q.deleted_at IS NOT NULL OR q.replaced_by_id IS NOT NULL THEN PERFORM public.app_fail('ACTION_NOT_ALLOWED'); END IF;
  RETURN public.app_admin_reactivate_location_qr_retained(p_qr_id,p_reason);
END $$;
REVOKE ALL ON FUNCTION public.app_admin_replace_location_qr(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.app_admin_reactivate_location_qr(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_replace_location_qr(TEXT,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_reactivate_location_qr(TEXT,TEXT) TO authenticated;

-- Ensure devices receive QR lifecycle and history changes too.
DO $$ DECLARE tbl TEXT; BEGIN
  IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY['location_qr_codes','location_qr_history'] LOOP
      IF NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=tbl) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',tbl);
      END IF;
    END LOOP;
  END IF;
END $$;
COMMIT;
