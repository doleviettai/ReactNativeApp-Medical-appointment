-- =====================================================================
-- Migration 004: Dynamic GPS Config, Branch Extensions, Floorplan Storage,
-- Unified Admin/Doctor/Patient QR Lifecycle, RLS & Realtime Sync.
--
-- Safe, idempotent PostgreSQL / Supabase migration.
-- Preserves all existing tables, foreign keys, and production data.
-- Contains ZERO mock/fake data.
--
-- Rollback guide (if ever needed):
--   DROP TRIGGER IF EXISTS app_on_doctor_room_change ON public.doctors;
--   DROP FUNCTION IF EXISTS public.app_on_doctor_room_change();
--   DROP FUNCTION IF EXISTS public.app_verify_location_qr(text, text);
--   DROP FUNCTION IF EXISTS public.app_doctor_revoke_my_qr(text, text);
--   DROP FUNCTION IF EXISTS public.app_doctor_create_room_qr(text, integer, boolean);
--   DROP FUNCTION IF EXISTS public.app_admin_replace_location_qr(text, text);
--   DROP FUNCTION IF EXISTS public.app_admin_revoke_location_qr(text, text);
--   DROP FUNCTION IF EXISTS public.app_admin_create_location_qr(jsonb);
--   DROP FUNCTION IF EXISTS public.app_admin_update_gps_settings(jsonb);
--   DROP FUNCTION IF EXISTS public.app_admin_restore_branch_history(bigint, text);
--   DROP TABLE IF EXISTS public.location_qr_history;
--   DROP TABLE IF EXISTS public.location_qr_codes;
--   DROP TABLE IF EXISTS public.gps_settings;
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. EXTEND PUBLIC.BRANCHES WITH CODE, COUNTRY, DESCRIPTION, AVATAR_URL
-- =====================================================================
ALTER TABLE IF EXISTS public.branches
  ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'Việt Nam',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '';

DROP INDEX IF EXISTS public.idx_branches_code;
CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_code ON public.branches (upper(code)) WHERE code <> '';

CREATE OR REPLACE FUNCTION public.app_admin_save_branch(p_branch JSONB, p_reason TEXT DEFAULT '')
RETURNS public.branches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_b public.branches;
  b public.branches;
  who TEXT;
  bid TEXT := nullif(p_branch->>'id', '');
  v_code TEXT := upper(trim(coalesce(p_branch->>'code', '')));
  lat DOUBLE PRECISION := round((p_branch->>'latitude')::numeric, 6);
  lng DOUBLE PRECISION := round((p_branch->>'longitude')::numeric, 6);
BEGIN
  PERFORM public.app_require_admin();
  IF nullif(trim(p_branch->>'name'), '') IS NULL OR nullif(trim(p_branch->>'address'), '') IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF lat IS NULL OR lng IS NULL OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 OR (lat = 0 AND lng = 0) THEN
    PERFORM public.app_fail('INVALID_COORDINATES');
  END IF;
  IF v_code <> '' AND EXISTS (
    SELECT 1 FROM public.branches WHERE upper(code) = v_code AND (bid IS NULL OR id <> bid)
  ) THEN
    PERFORM public.app_fail('NAME_TAKEN');
  END IF;

  SELECT full_name INTO who FROM public.profiles WHERE id = auth.uid();

  IF bid IS NOT NULL THEN
    SELECT * INTO old_b FROM public.branches WHERE id = bid FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

    UPDATE public.branches SET
      name = trim(p_branch->>'name'),
      code = coalesce(upper(trim(p_branch->>'code')), code),
      address = trim(p_branch->>'address'),
      country = coalesce(nullif(trim(p_branch->>'country'), ''), country),
      city = coalesce(trim(p_branch->>'city'), ''),
      district = coalesce(trim(p_branch->>'district'), ''),
      description = coalesce(trim(p_branch->>'description'), description),
      avatar_url = coalesce(trim(p_branch->>'avatar_url'), avatar_url),
      latitude = lat,
      longitude = lng,
      phone = coalesce(trim(p_branch->>'phone'), ''),
      emergency_phone = coalesce(trim(p_branch->>'emergency_phone'), ''),
      operating_hours = coalesce(trim(p_branch->>'operating_hours'), ''),
      contact_email = coalesce(trim(p_branch->>'contact_email'), ''),
      is_active = coalesce((p_branch->>'is_active')::boolean, true),
      location_version = location_version + 1,
      updated_by = auth.uid(),
      updated_at = now()
    WHERE id = bid
    RETURNING * INTO b;
  ELSE
    INSERT INTO public.branches(
      name, code, address, country, city, district, description, avatar_url,
      latitude, longitude, phone, emergency_phone, operating_hours, contact_email, is_active, updated_by
    ) VALUES (
      trim(p_branch->>'name'),
      coalesce(upper(trim(p_branch->>'code')), ''),
      trim(p_branch->>'address'),
      coalesce(nullif(trim(p_branch->>'country'), ''), 'Việt Nam'),
      coalesce(trim(p_branch->>'city'), ''),
      coalesce(trim(p_branch->>'district'), ''),
      coalesce(trim(p_branch->>'description'), ''),
      coalesce(trim(p_branch->>'avatar_url'), ''),
      lat, lng,
      coalesce(trim(p_branch->>'phone'), ''),
      coalesce(trim(p_branch->>'emergency_phone'), ''),
      coalesce(trim(p_branch->>'operating_hours'), ''),
      coalesce(trim(p_branch->>'contact_email'), ''),
      coalesce((p_branch->>'is_active')::boolean, true),
      auth.uid()
    ) RETURNING * INTO b;
  END IF;

  INSERT INTO public.branch_location_history(
    branch_id, branch_name, changed_by, changed_by_name,
    old_address, new_address, old_city, new_city, old_district, new_district,
    old_latitude, old_longitude, new_latitude, new_longitude,
    old_version, new_version, reason
  ) VALUES (
    b.id, b.name, auth.uid(), coalesce(who, ''),
    coalesce(old_b.address, ''), b.address,
    coalesce(old_b.city, ''), b.city,
    coalesce(old_b.district, ''), b.district,
    old_b.latitude, old_b.longitude, lat, lng,
    coalesce(old_b.location_version, 0), b.location_version,
    coalesce(nullif(trim(p_reason), ''), CASE WHEN bid IS NULL THEN 'Tạo chi nhánh mới' ELSE 'Cập nhật vị trí phòng khám' END)
  );

  PERFORM public.app_audit(
    'admin', 'update_branch', 'branch', b.id,
    CASE WHEN bid IS NOT NULL THEN to_jsonb(old_b) END,
    to_jsonb(b), p_reason
  );
  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_restore_branch_history(p_history_id BIGINT, p_reason TEXT DEFAULT '')
RETURNS public.branches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  h public.branch_location_history;
  old_b public.branches;
  b public.branches;
  who TEXT;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO h FROM public.branch_location_history WHERE id = p_history_id;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  SELECT * INTO old_b FROM public.branches WHERE id = h.branch_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  SELECT full_name INTO who FROM public.profiles WHERE id = auth.uid();

  UPDATE public.branches SET
    address = h.new_address,
    city = h.new_city,
    district = h.new_district,
    latitude = h.new_latitude,
    longitude = h.new_longitude,
    location_version = location_version + 1,
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = h.branch_id
  RETURNING * INTO b;

  INSERT INTO public.branch_location_history(
    branch_id, branch_name, changed_by, changed_by_name,
    old_address, new_address, old_city, new_city, old_district, new_district,
    old_latitude, old_longitude, new_latitude, new_longitude,
    old_version, new_version, reason
  ) VALUES (
    b.id, b.name, auth.uid(), coalesce(who, ''),
    old_b.address, b.address, old_b.city, b.city, old_b.district, b.district,
    old_b.latitude, old_b.longitude, b.latitude, b.longitude,
    old_b.location_version, b.location_version,
    coalesce(nullif(trim(p_reason), ''), 'Khôi phục vị trí từ phiên bản v' || h.new_version)
  );

  PERFORM public.app_audit('admin', 'update_branch', 'branch', b.id, to_jsonb(old_b), to_jsonb(b), 'Khôi phục vị trí v' || h.new_version);
  RETURN b;
END $$;

-- =====================================================================
-- 2. GPS BUSINESS CONFIGURATION (ADMIN-MANAGED, SAFE BOUNDS)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.gps_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  distance_unit TEXT NOT NULL DEFAULT 'km' CHECK (distance_unit IN ('km', 'm')),
  search_radius_km DOUBLE PRECISION NOT NULL DEFAULT 25 CHECK (search_radius_km BETWEEN 1 AND 200),
  accuracy_threshold_meters INTEGER NOT NULL DEFAULT 100 CHECK (accuracy_threshold_meters BETWEEN 10 AND 500),
  update_interval_seconds INTEGER NOT NULL DEFAULT 5 CHECK (update_interval_seconds BETWEEN 2 AND 60),
  visibility_policy TEXT NOT NULL DEFAULT 'active_only' CHECK (visibility_policy IN ('always_show', 'active_only', 'on_request')),
  routing_profile TEXT NOT NULL DEFAULT 'driving' CHECK (routing_profile IN ('driving', 'walking', 'cycling')),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.gps_settings(id) VALUES ('default') ON CONFLICT DO NOTHING;

ALTER TABLE public.gps_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gps_settings FROM anon, authenticated;
GRANT SELECT ON public.gps_settings TO authenticated;
DROP POLICY IF EXISTS app_read ON public.gps_settings;
CREATE POLICY app_read ON public.gps_settings FOR SELECT TO authenticated USING (public.has_required_aal());

CREATE OR REPLACE FUNCTION public.app_admin_update_gps_settings(p_patch JSONB)
RETURNS public.gps_settings LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_s public.gps_settings;
  s public.gps_settings;
BEGIN
  PERFORM public.app_require_admin();
  INSERT INTO public.gps_settings(id) VALUES ('default') ON CONFLICT DO NOTHING;
  SELECT * INTO old_s FROM public.gps_settings WHERE id = 'default' FOR UPDATE;

  UPDATE public.gps_settings SET
    distance_unit = coalesce(nullif(trim(p_patch->>'distance_unit'), ''), distance_unit),
    search_radius_km = coalesce((p_patch->>'search_radius_km')::double precision, search_radius_km),
    accuracy_threshold_meters = coalesce((p_patch->>'accuracy_threshold_meters')::integer, accuracy_threshold_meters),
    update_interval_seconds = coalesce((p_patch->>'update_interval_seconds')::integer, update_interval_seconds),
    visibility_policy = coalesce(nullif(trim(p_patch->>'visibility_policy'), ''), visibility_policy),
    routing_profile = coalesce(nullif(trim(p_patch->>'routing_profile'), ''), routing_profile),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = 'default'
  RETURNING * INTO s;

  PERFORM public.app_audit('admin', 'update_gps_settings', 'gps_settings', 'default', to_jsonb(old_s), to_jsonb(s), 'Cập nhật cấu hình GPS');
  RETURN s;
EXCEPTION
  WHEN check_violation OR not_null_violation OR data_exception THEN
    RAISE EXCEPTION 'VALIDATION' USING errcode = 'P0001';
END $$;

-- =====================================================================
-- 3. SUPABASE STORAGE BUCKET FOR FLOORPLAN IMAGES (NO BASE64 IN DB)
-- =====================================================================
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'floorplans', 'floorplans', TRUE, 5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  )
  ON CONFLICT (id) DO UPDATE SET
    public = TRUE,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

  DROP POLICY IF EXISTS "floorplans: authenticated read" ON storage.objects;
  DROP POLICY IF EXISTS "floorplans: admin write" ON storage.objects;
  DROP POLICY IF EXISTS "floorplans: admin delete" ON storage.objects;

  CREATE POLICY "floorplans: authenticated read" ON storage.objects
    FOR SELECT TO authenticated
    USING (public.has_required_aal() AND bucket_id = 'floorplans');

  CREATE POLICY "floorplans: admin write" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (public.has_required_aal() AND public.is_admin() AND bucket_id = 'floorplans');

  CREATE POLICY "floorplans: admin delete" ON storage.objects
    FOR DELETE TO authenticated
    USING (public.has_required_aal() AND public.is_admin() AND bucket_id = 'floorplans');
END $$;

-- =====================================================================
-- 4. UNIFIED LOCATION & DOCTOR QR CODES + IMMUTABLE HISTORY
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.location_qr_codes (
  id TEXT PRIMARY KEY DEFAULT 'lqr-' || gen_random_uuid()::text,
  token TEXT NOT NULL UNIQUE CHECK (length(token) BETWEEN 16 AND 200),
  qr_type TEXT NOT NULL CHECK (qr_type IN ('branch', 'building', 'floor', 'indoor_location', 'reception', 'room', 'doctor_room')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  building_id TEXT REFERENCES public.indoor_buildings(id) ON DELETE SET NULL,
  floor_id TEXT REFERENCES public.indoor_floors(id) ON DELETE SET NULL,
  room_object_id TEXT,
  room_code TEXT NOT NULL DEFAULT '',
  node_id TEXT,
  map_version_id TEXT REFERENCES public.indoor_map_versions(id) ON DELETE SET NULL,
  doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 200),
  location_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'replaced', 'expired')),
  replaced_by_id TEXT REFERENCES public.location_qr_codes(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoke_reason TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'doctor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_location_qr_token ON public.location_qr_codes (token);
CREATE INDEX IF NOT EXISTS idx_location_qr_branch ON public.location_qr_codes (branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_location_qr_doctor ON public.location_qr_codes (doctor_id, status) WHERE doctor_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.location_qr_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  qr_id TEXT NOT NULL REFERENCES public.location_qr_codes(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('created', 'revoked', 'replaced', 'auto_revoked_room_changed')),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_location_qr_history_qr ON public.location_qr_history (qr_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_location_qr_history_branch ON public.location_qr_history (branch_id, id DESC);

-- RLS: Admin reads all; Doctor reads own doctor_room QRs; Patients verify via RPC only.
ALTER TABLE public.location_qr_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_qr_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.location_qr_codes FROM anon, authenticated;
REVOKE ALL ON public.location_qr_history FROM anon, authenticated;
GRANT SELECT ON public.location_qr_codes TO authenticated;
GRANT SELECT ON public.location_qr_history TO authenticated;

DROP POLICY IF EXISTS app_read ON public.location_qr_codes;
CREATE POLICY app_read ON public.location_qr_codes FOR SELECT TO authenticated
  USING (
    public.has_required_aal() AND (
      public.is_admin()
      OR (doctor_id IS NOT NULL AND doctor_id IN (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid()))
    )
  );

DROP POLICY IF EXISTS app_read ON public.location_qr_history;
CREATE POLICY app_read ON public.location_qr_history FOR SELECT TO authenticated
  USING (
    public.has_required_aal() AND (
      public.is_admin()
      OR qr_id IN (
        SELECT q.id FROM public.location_qr_codes q
        WHERE q.doctor_id IN (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
      )
    )
  );

-- Helper: log QR history
CREATE OR REPLACE FUNCTION public.app_log_qr_history(
  p_qr_id TEXT, p_branch_id TEXT, p_action TEXT, p_actor_role TEXT, p_reason TEXT DEFAULT ''
) RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.location_qr_history(qr_id, branch_id, action, actor_id, actor_role, actor_name, reason)
  VALUES (
    p_qr_id, p_branch_id, p_action, auth.uid(), p_actor_role,
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), ''),
    coalesce(trim(p_reason), '')
  );
$$;

-- Admin: create location QR
CREATE OR REPLACE FUNCTION public.app_admin_create_location_qr(p_input JSONB)
RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  q public.location_qr_codes;
  v_branch_id TEXT := nullif(trim(p_input->>'branch_id'), '');
  v_building_id TEXT := nullif(trim(p_input->>'building_id'), '');
  v_floor_id TEXT := nullif(trim(p_input->>'floor_id'), '');
  v_type TEXT := trim(coalesce(p_input->>'qr_type', ''));
  v_label TEXT := trim(coalesce(p_input->>'label', ''));
  v_token TEXT := 'CCQR:v1:' || replace(gen_random_uuid()::text, '-', '') || substr(md5(clock_timestamp()::text), 1, 8);
  v_expires TIMESTAMPTZ := CASE
    WHEN nullif(trim(p_input->>'expires_at'), '') IS NOT NULL THEN (p_input->>'expires_at')::timestamptz
    ELSE NULL
  END;
BEGIN
  PERFORM public.app_require_admin();
  IF v_branch_id IS NULL OR v_label = '' THEN PERFORM public.app_fail('VALIDATION'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = v_branch_id) THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v_building_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.indoor_buildings WHERE id = v_building_id AND branch_id = v_branch_id) THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF v_floor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.indoor_floors WHERE id = v_floor_id AND branch_id = v_branch_id) THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  INSERT INTO public.location_qr_codes(
    token, qr_type, version, branch_id, building_id, floor_id,
    room_object_id, room_code, node_id, map_version_id,
    label, location_hint, status, expires_at, created_by, created_by_role
  ) VALUES (
    v_token, v_type, 1, v_branch_id, v_building_id, v_floor_id,
    nullif(trim(p_input->>'room_object_id'), ''),
    coalesce(trim(p_input->>'room_code'), ''),
    nullif(trim(p_input->>'node_id'), ''),
    nullif(trim(p_input->>'map_version_id'), ''),
    v_label,
    coalesce(trim(p_input->>'location_hint'), ''),
    'active',
    v_expires,
    auth.uid(),
    'admin'
  ) RETURNING * INTO q;

  PERFORM public.app_log_qr_history(q.id, q.branch_id, 'created', 'admin', 'Admin tạo mã QR ' || q.qr_type || ': ' || q.label);
  PERFORM public.app_audit('admin', 'create_location_qr', 'location_qr_code', q.id, NULL, to_jsonb(q), q.label);
  RETURN q;
EXCEPTION
  WHEN check_violation OR not_null_violation OR foreign_key_violation OR data_exception THEN
    RAISE EXCEPTION 'VALIDATION' USING errcode = 'P0001';
END $$;

-- Admin: revoke location QR
CREATE OR REPLACE FUNCTION public.app_admin_revoke_location_qr(p_qr_id TEXT, p_reason TEXT DEFAULT '')
RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  q public.location_qr_codes;
  why TEXT := coalesce(nullif(trim(p_reason), ''), 'Quản trị viên thu hồi mã QR');
BEGIN
  PERFORM public.app_require_admin();
  UPDATE public.location_qr_codes SET
    status = 'revoked',
    revoked_at = now(),
    revoked_by = auth.uid(),
    revoke_reason = why,
    updated_at = now()
  WHERE id = p_qr_id AND status = 'active'
  RETURNING * INTO q;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  PERFORM public.app_log_qr_history(q.id, q.branch_id, 'revoked', 'admin', why);
  PERFORM public.app_audit('admin', 'revoke_location_qr', 'location_qr_code', q.id, NULL, to_jsonb(q), why);
  RETURN q;
END $$;

-- Admin: replace location QR atomically
CREATE OR REPLACE FUNCTION public.app_admin_replace_location_qr(p_qr_id TEXT, p_reason TEXT DEFAULT '')
RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_q public.location_qr_codes;
  new_q public.location_qr_codes;
  v_token TEXT := 'CCQR:v1:' || replace(gen_random_uuid()::text, '-', '') || substr(md5(clock_timestamp()::text), 1, 8);
  why TEXT := coalesce(nullif(trim(p_reason), ''), 'Tạo mã QR thay thế');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_q FROM public.location_qr_codes WHERE id = p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  INSERT INTO public.location_qr_codes(
    token, qr_type, version, branch_id, building_id, floor_id,
    room_object_id, room_code, node_id, map_version_id, doctor_id,
    label, location_hint, status, expires_at, created_by, created_by_role
  ) VALUES (
    v_token, old_q.qr_type, old_q.version + 1, old_q.branch_id, old_q.building_id, old_q.floor_id,
    old_q.room_object_id, old_q.room_code, old_q.node_id, old_q.map_version_id, old_q.doctor_id,
    old_q.label, old_q.location_hint, 'active', old_q.expires_at, auth.uid(), 'admin'
  ) RETURNING * INTO new_q;

  UPDATE public.location_qr_codes SET
    status = 'replaced',
    replaced_by_id = new_q.id,
    revoked_at = now(),
    revoked_by = auth.uid(),
    revoke_reason = why,
    updated_at = now()
  WHERE id = old_q.id;

  PERFORM public.app_log_qr_history(old_q.id, old_q.branch_id, 'replaced', 'admin', why);
  PERFORM public.app_log_qr_history(new_q.id, new_q.branch_id, 'created', 'admin', 'Thay thế cho ' || old_q.id);
  PERFORM public.app_audit('admin', 'replace_location_qr', 'location_qr_code', new_q.id, to_jsonb(old_q), to_jsonb(new_q), why);
  RETURN new_q;
END $$;

-- Doctor: create or get active QR for THEIR OWN assigned room ONLY
CREATE OR REPLACE FUNCTION public.app_doctor_create_room_qr(
  p_label TEXT DEFAULT '', p_expires_days INTEGER DEFAULT 90, p_force_new BOOLEAN DEFAULT FALSE
) RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc_id UUID := public.app_require_doctor();
  doc public.doctors;
  prof public.profiles;
  br public.branches;
  pub_ver public.indoor_map_versions;
  room_obj public.indoor_map_objects;
  existing_q public.location_qr_codes;
  new_q public.location_qr_codes;
  v_token TEXT := 'CCQR:v1:' || replace(gen_random_uuid()::text, '-', '') || substr(md5(clock_timestamp()::text), 1, 8);
  v_label TEXT;
  v_expires TIMESTAMPTZ;
BEGIN
  SELECT * INTO doc FROM public.doctors WHERE id = v_doc_id;
  IF NOT FOUND OR NOT doc.is_active THEN PERFORM public.app_fail('FORBIDDEN'); END IF;
  SELECT * INTO prof FROM public.profiles WHERE id = doc.profile_id;
  IF doc.branch_id IS NULL THEN PERFORM public.app_fail('VALIDATION'); END IF;
  SELECT * INTO br FROM public.branches WHERE id = doc.branch_id AND is_active = TRUE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  -- Locate assigned room in published indoor map (if published map exists)
  SELECT * INTO pub_ver FROM public.indoor_map_versions WHERE branch_id = doc.branch_id AND status = 'published' LIMIT 1;
  IF pub_ver.id IS NOT NULL THEN
    SELECT * INTO room_obj FROM public.indoor_map_objects
    WHERE map_version_id = pub_ver.id AND is_active = TRUE AND object_type = 'room'
      AND (v_doc_id = ANY(doctor_ids) OR (trim(doc.room) <> '' AND lower(trim(code)) = lower(trim(doc.room))))
    ORDER BY (v_doc_id = ANY(doctor_ids)) DESC
    LIMIT 1;
  END IF;

  IF room_obj.id IS NULL AND nullif(trim(doc.room), '') IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  -- Reuse existing active QR unless p_force_new is requested
  SELECT * INTO existing_q FROM public.location_qr_codes
  WHERE doctor_id = v_doc_id AND qr_type = 'doctor_room' AND status = 'active'
    AND (expires_at IS NULL OR expires_at > now())
  ORDER BY created_at DESC LIMIT 1;

  IF existing_q.id IS NOT NULL AND NOT coalesce(p_force_new, FALSE) THEN
    RETURN existing_q;
  END IF;

  v_label := coalesce(nullif(trim(p_label), ''), 'BS. ' || coalesce(prof.full_name, '') || ' · ' || coalesce(nullif(room_obj.code, ''), doc.room));
  v_expires := CASE WHEN p_expires_days IS NOT NULL AND p_expires_days BETWEEN 1 AND 365 THEN now() + make_interval(days => p_expires_days) ELSE NULL END;

  INSERT INTO public.location_qr_codes(
    token, qr_type, version, branch_id, building_id, floor_id,
    room_object_id, room_code, node_id, map_version_id, doctor_id,
    label, location_hint, status, expires_at, created_by, created_by_role
  ) VALUES (
    v_token, 'doctor_room', coalesce(existing_q.version, 0) + 1, doc.branch_id,
    room_obj.building_id, room_obj.floor_id,
    room_obj.id, coalesce(nullif(room_obj.code, ''), trim(doc.room)),
    room_obj.entry_node_id, pub_ver.id, v_doc_id,
    v_label,
    coalesce(room_obj.name, 'Phòng ' || trim(doc.room)),
    'active', v_expires, auth.uid(), 'doctor'
  ) RETURNING * INTO new_q;

  IF existing_q.id IS NOT NULL THEN
    UPDATE public.location_qr_codes SET
      status = 'replaced',
      replaced_by_id = new_q.id,
      revoked_at = now(),
      revoked_by = auth.uid(),
      revoke_reason = 'Bác sĩ tạo mã QR mới',
      updated_at = now()
    WHERE id = existing_q.id;
    PERFORM public.app_log_qr_history(existing_q.id, existing_q.branch_id, 'replaced', 'doctor', 'Bác sĩ tạo mã QR mới');
  END IF;

  PERFORM public.app_log_qr_history(new_q.id, new_q.branch_id, 'created', 'doctor', 'Bác sĩ sinh mã QR phòng khám');
  RETURN new_q;
END $$;

-- Doctor: revoke own QR
CREATE OR REPLACE FUNCTION public.app_doctor_revoke_my_qr(p_qr_id TEXT, p_reason TEXT DEFAULT '')
RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc_id UUID := public.app_require_doctor();
  q public.location_qr_codes;
  why TEXT := coalesce(nullif(trim(p_reason), ''), 'Bác sĩ thu hồi mã QR');
BEGIN
  UPDATE public.location_qr_codes SET
    status = 'revoked',
    revoked_at = now(),
    revoked_by = auth.uid(),
    revoke_reason = why,
    updated_at = now()
  WHERE id = p_qr_id AND doctor_id = v_doc_id AND status = 'active'
  RETURNING * INTO q;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  PERFORM public.app_log_qr_history(q.id, q.branch_id, 'revoked', 'doctor', why);
  RETURN q;
END $$;

-- Trigger: auto-revoke doctor_room QRs if doctor's room, branch, or active status changes
CREATE OR REPLACE FUNCTION public.app_on_doctor_room_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r RECORD;
BEGIN
  IF row(NEW.room, NEW.branch_id, NEW.is_active) IS DISTINCT FROM row(OLD.room, OLD.branch_id, OLD.is_active) THEN
    FOR r IN
      UPDATE public.location_qr_codes SET
        status = 'revoked',
        revoked_at = now(),
        revoke_reason = 'Phân công phòng làm việc hoặc trạng thái bác sĩ đã thay đổi',
        updated_at = now()
      WHERE doctor_id = NEW.id AND qr_type = 'doctor_room' AND status = 'active'
      RETURNING id, branch_id
    LOOP
      INSERT INTO public.location_qr_history(qr_id, branch_id, action, actor_id, actor_role, actor_name, reason)
      VALUES (r.id, r.branch_id, 'auto_revoked_room_changed', auth.uid(), 'system', 'Hệ thống', 'Phân công phòng hoặc trạng thái bác sĩ thay đổi');
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS app_on_doctor_room_change ON public.doctors;
CREATE TRIGGER app_on_doctor_room_change
  AFTER UPDATE OF room, branch_id, is_active ON public.doctors
  FOR EACH ROW EXECUTE FUNCTION public.app_on_doctor_room_change();

-- Patient/Authenticated QR Verification (returns ONLY safe public data — zero private phone/email/patient data!)
CREATE OR REPLACE FUNCTION public.app_verify_location_qr(p_token TEXT, p_expected_branch_id TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_token TEXT := trim(coalesce(p_token, ''));
  q public.location_qr_codes;
  br public.branches;
  bld public.indoor_buildings;
  fl public.indoor_floors;
  pub_ver public.indoor_map_versions;
  room_obj public.indoor_map_objects;
  doc public.doctors;
  prof public.profiles;
  spec public.specialties;
  resolved_node_id TEXT;
BEGIN
  IF NOT public.has_required_aal() THEN PERFORM public.app_fail('FORBIDDEN'); END IF;
  IF v_token = '' OR NOT starts_with(v_token, 'CCQR:v1:') THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'INVALID_QR_FORMAT');
  END IF;

  SELECT * INTO q FROM public.location_qr_codes WHERE token = v_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'QR_NOT_FOUND');
  END IF;

  IF q.status = 'replaced' THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'QR_REPLACED', 'qrBranchId', q.branch_id);
  END IF;
  IF q.status = 'revoked' THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'QR_REVOKED', 'qrBranchId', q.branch_id);
  END IF;
  IF q.status = 'expired' OR (q.expires_at IS NOT NULL AND q.expires_at <= now()) THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'QR_EXPIRED', 'qrBranchId', q.branch_id);
  END IF;

  IF nullif(trim(p_expected_branch_id), '') IS NOT NULL AND q.branch_id <> trim(p_expected_branch_id) THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'WRONG_BRANCH', 'qrBranchId', q.branch_id);
  END IF;

  SELECT * INTO br FROM public.branches WHERE id = q.branch_id;
  IF NOT FOUND OR NOT br.is_active THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'ROOM_CLOSED', 'qrBranchId', q.branch_id);
  END IF;

  SELECT * INTO pub_ver FROM public.indoor_map_versions WHERE branch_id = q.branch_id AND status = 'published' LIMIT 1;

  IF q.qr_type IN ('indoor_location', 'reception', 'room') AND pub_ver.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'MAP_UNPUBLISHED', 'qrBranchId', q.branch_id);
  END IF;

  IF q.building_id IS NOT NULL THEN
    SELECT * INTO bld FROM public.indoor_buildings WHERE id = q.building_id AND is_active = TRUE;
  END IF;
  IF q.floor_id IS NOT NULL THEN
    SELECT * INTO fl FROM public.indoor_floors WHERE id = q.floor_id AND is_active = TRUE;
  END IF;

  resolved_node_id := q.node_id;

  IF pub_ver.id IS NOT NULL AND (q.room_object_id IS NOT NULL OR q.room_code <> '') THEN
    SELECT * INTO room_obj FROM public.indoor_map_objects
    WHERE map_version_id = pub_ver.id
      AND (id = q.room_object_id OR (q.room_code <> '' AND lower(trim(code)) = lower(trim(q.room_code))))
    LIMIT 1;
    IF room_obj.id IS NOT NULL THEN
      IF NOT room_obj.is_active THEN
        RETURN jsonb_build_object('ok', false, 'errorCode', 'ROOM_CLOSED', 'qrBranchId', q.branch_id);
      END IF;
      resolved_node_id := coalesce(room_obj.entry_node_id, resolved_node_id);
      IF bld.id IS NULL THEN SELECT * INTO bld FROM public.indoor_buildings WHERE id = room_obj.building_id; END IF;
      IF fl.id IS NULL THEN SELECT * INTO fl FROM public.indoor_floors WHERE id = room_obj.floor_id; END IF;
    END IF;
  END IF;

  IF q.qr_type = 'doctor_room' AND q.doctor_id IS NOT NULL THEN
    SELECT * INTO doc FROM public.doctors WHERE id = q.doctor_id;
    IF NOT FOUND OR NOT doc.is_active OR doc.branch_id <> q.branch_id THEN
      RETURN jsonb_build_object('ok', false, 'errorCode', 'QR_REVOKED', 'qrBranchId', q.branch_id);
    END IF;
    SELECT * INTO prof FROM public.profiles WHERE id = doc.profile_id;
    SELECT * INTO spec FROM public.specialties WHERE id = doc.specialty_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'qr', jsonb_build_object(
      'id', q.id,
      'qrType', q.qr_type,
      'version', q.version,
      'label', q.label,
      'locationHint', q.location_hint
    ),
    'location', jsonb_build_object(
      'branchId', br.id,
      'branchName', br.name,
      'branchAddress', br.address,
      'buildingId', bld.id,
      'buildingName', coalesce(bld.name, ''),
      'floorId', fl.id,
      'floorName', coalesce(fl.name, ''),
      'roomObjectId', room_obj.id,
      'roomCode', coalesce(nullif(room_obj.code, ''), q.room_code),
      'roomName', coalesce(nullif(room_obj.name, ''), q.label),
      'nodeId', resolved_node_id,
      'mapVersionId', pub_ver.id
    ),
    'doctor', CASE WHEN doc.id IS NOT NULL THEN jsonb_build_object(
      'id', doc.id,
      'fullName', coalesce(prof.full_name, ''),
      'avatarUrl', coalesce(prof.avatar_url, ''),
      'specialtyName', coalesce(spec.name, ''),
      'roomCode', coalesce(nullif(room_obj.code, ''), doc.room),
      'yearsExperience', coalesce(doc.years_experience, 0)
    ) ELSE NULL END
  );
END $$;

-- =====================================================================
-- 5. FUNCTION PERMISSIONS & SUPABASE REALTIME PUBLICATION
-- =====================================================================
REVOKE EXECUTE ON FUNCTION public.app_admin_restore_branch_history(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_restore_branch_history(BIGINT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_update_gps_settings(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_update_gps_settings(JSONB) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_create_location_qr(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_create_location_qr(JSONB) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_revoke_location_qr(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_revoke_location_qr(TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_replace_location_qr(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_replace_location_qr(TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_doctor_create_room_qr(TEXT, INTEGER, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_doctor_create_room_qr(TEXT, INTEGER, BOOLEAN) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_doctor_revoke_my_qr(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_doctor_revoke_my_qr(TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_verify_location_qr(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_verify_location_qr(TEXT, TEXT) TO authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['gps_settings', 'location_qr_codes', 'indoor_buildings', 'indoor_floors', 'indoor_qr_locations'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
