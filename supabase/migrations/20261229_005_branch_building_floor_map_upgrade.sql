-- =====================================================================
-- Migration 005: Comprehensive Branch, Building, Floor Lifecycle,
-- Strict Building-Floor Integrity, Draft/Saved/Published Map Workflow,
-- Real-World Measurement Calibration, and Safe Dependency Guards.
--
-- Safe, idempotent PostgreSQL / Supabase migration.
-- Preserves all existing tables, foreign keys, and production data.
-- Contains ZERO mock/fake data.
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. BRANCH LIFECYCLE (draft | active | inactive | archived | deleted)
-- =====================================================================
ALTER TABLE IF EXISTS public.branches
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

UPDATE public.branches
SET status = CASE WHEN is_active THEN 'active' ELSE 'inactive' END
WHERE status IS NULL OR status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'branches_status_check'
  ) THEN
    ALTER TABLE public.branches
      ADD CONSTRAINT branches_status_check
      CHECK (status IN ('draft', 'active', 'inactive', 'archived', 'deleted'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_branches_status ON public.branches (status, updated_at DESC);

-- =====================================================================
-- 2. BUILDING LIFECYCLE & EXTENDED METADATA
-- =====================================================================
ALTER TABLE IF EXISTS public.indoor_buildings
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS expected_floors INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS display_info TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

UPDATE public.indoor_buildings
SET status = CASE WHEN is_active THEN 'active' ELSE 'inactive' END
WHERE status IS NULL OR status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'indoor_buildings_status_check'
  ) THEN
    ALTER TABLE public.indoor_buildings
      ADD CONSTRAINT indoor_buildings_status_check
      CHECK (status IN ('draft', 'active', 'inactive', 'archived', 'deleted'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'indoor_buildings_expected_floors_check'
  ) THEN
    ALTER TABLE public.indoor_buildings
      ADD CONSTRAINT indoor_buildings_expected_floors_check
      CHECK (expected_floors >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_indoor_buildings_status
  ON public.indoor_buildings (branch_id, status, sort_order);

-- =====================================================================
-- 3. FLOOR LIFECYCLE, CODE, CALIBRATION & STRICT BUILDING-BRANCH CHECK
-- =====================================================================
ALTER TABLE IF EXISTS public.indoor_floors
  ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS calibration_unit TEXT NOT NULL DEFAULT 'm',
  ADD COLUMN IF NOT EXISTS pixels_per_meter DOUBLE PRECISION NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS grid_size_meters DOUBLE PRECISION NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

UPDATE public.indoor_floors
SET status = CASE WHEN is_active THEN 'active' ELSE 'inactive' END
WHERE status IS NULL OR status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted');

-- Step 3a: Safe, non-destructive floor code backfill & duplicate disambiguation.
-- Never deletes any existing floor row. Preserves all foreign keys and logs disambiguation in history.
DO $$
DECLARE
  rec RECORD;
  v_base TEXT;
  v_candidate TEXT;
  v_suffix INTEGER;
BEGIN
  -- Normalize existing non-empty codes first
  UPDATE public.indoor_floors
  SET code = upper(trim(code))
  WHERE code IS NOT NULL AND code <> upper(trim(code));

  -- Backfill empty codes safely in deterministic order (active floors first, then oldest)
  FOR rec IN
    SELECT id, branch_id, building_id, floor_number, name, status, is_active
    FROM public.indoor_floors
    WHERE code IS NULL OR trim(code) = ''
    ORDER BY building_id, (status = 'active') DESC, is_active DESC, created_at ASC, id ASC
  LOOP
    IF rec.floor_number < 0 THEN
      v_base := 'B' || abs(rec.floor_number)::text;
    ELSIF rec.floor_number = 0 THEN
      v_base := 'G';
    ELSIF lower(coalesce(rec.name, '')) LIKE '%hầm%' OR lower(coalesce(rec.name, '')) LIKE '%ham%' THEN
      v_base := 'B1';
    ELSE
      v_base := 'F' || rec.floor_number::text;
    END IF;

    v_candidate := v_base;
    v_suffix := 2;
    WHILE EXISTS (
      SELECT 1 FROM public.indoor_floors
      WHERE building_id = rec.building_id
        AND id <> rec.id
        AND status <> 'deleted'
        AND upper(trim(code)) = v_candidate
    ) LOOP
      v_candidate := v_base || '-' || v_suffix::text;
      v_suffix := v_suffix + 1;
    END LOOP;

    UPDATE public.indoor_floors SET code = v_candidate WHERE id = rec.id;

    IF v_candidate <> ('F' || rec.floor_number::text) AND rec.floor_number > 0 THEN
      INSERT INTO public.indoor_map_change_history(id, branch_id, map_version_id, action, actor_id, actor_name, summary)
      VALUES (
        'ich-mig005-' || gen_random_uuid()::text,
        rec.branch_id,
        NULL,
        'update_floor',
        'system',
        'Migration 005',
        format('Tự động gán mã tầng không trùng "%s" cho tầng "%s" (ID: %s, floor_number=%s) để tránh lỗi unique index 23505', v_candidate, rec.name, rec.id, rec.floor_number)
      );
    END IF;
  END LOOP;

  -- Also resolve any pre-existing non-empty duplicate codes in the same building without deleting rows
  FOR rec IN
    WITH ranked AS (
      SELECT
        id, branch_id, building_id, code, name,
        row_number() OVER (
          PARTITION BY building_id, upper(trim(code))
          ORDER BY (status = 'active') DESC, is_active DESC, created_at ASC, id ASC
        ) AS rn
      FROM public.indoor_floors
      WHERE building_id IS NOT NULL AND code IS NOT NULL AND trim(code) <> '' AND status <> 'deleted'
    )
    SELECT id, branch_id, building_id, upper(trim(code)) AS norm_code, name
    FROM ranked
    WHERE rn > 1
  LOOP
    v_suffix := 2;
    v_candidate := rec.norm_code || '-' || v_suffix::text;
    WHILE EXISTS (
      SELECT 1 FROM public.indoor_floors
      WHERE building_id = rec.building_id
        AND id <> rec.id
        AND status <> 'deleted'
        AND upper(trim(code)) = v_candidate
    ) LOOP
      v_suffix := v_suffix + 1;
      v_candidate := rec.norm_code || '-' || v_suffix::text;
    END LOOP;

    UPDATE public.indoor_floors SET code = v_candidate WHERE id = rec.id;

    INSERT INTO public.indoor_map_change_history(id, branch_id, map_version_id, action, actor_id, actor_name, summary)
    VALUES (
      'ich-mig005-' || gen_random_uuid()::text,
      rec.branch_id,
      NULL,
      'update_floor',
      'system',
      'Migration 005',
      format('Phát hiện trùng mã tầng "%s" trong cùng tòa nhà; đổi mã tầng "%s" (ID: %s) thành "%s" (giữ nguyên mọi quan hệ)', rec.norm_code, rec.name, rec.id, v_candidate)
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_floors_status_check') THEN
    ALTER TABLE public.indoor_floors
      ADD CONSTRAINT indoor_floors_status_check
      CHECK (status IN ('draft', 'active', 'inactive', 'archived', 'deleted'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_floors_calibration_unit_check') THEN
    ALTER TABLE public.indoor_floors
      ADD CONSTRAINT indoor_floors_calibration_unit_check
      CHECK (calibration_unit IN ('m', 'cm', 'mm'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_floors_ppm_check') THEN
    ALTER TABLE public.indoor_floors
      ADD CONSTRAINT indoor_floors_ppm_check
      CHECK (pixels_per_meter > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_floors_grid_check') THEN
    ALTER TABLE public.indoor_floors
      ADD CONSTRAINT indoor_floors_grid_check
      CHECK (grid_size_meters > 0);
  END IF;
END $$;

-- Unique floor code per building (case-insensitive, trimmed, non-deleted floors); different buildings may reuse the same code.
DROP INDEX IF EXISTS public.idx_indoor_floors_building_code;
CREATE UNIQUE INDEX IF NOT EXISTS idx_indoor_floors_building_code
  ON public.indoor_floors (building_id, upper(trim(code)))
  WHERE building_id IS NOT NULL
    AND code IS NOT NULL
    AND trim(code) <> ''
    AND status <> 'deleted';

-- Database-level trigger: guarantee floor.building_id belongs to floor.branch_id
CREATE OR REPLACE FUNCTION public.app_enforce_floor_building_branch()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_bld_branch TEXT;
BEGIN
  IF NEW.building_id IS NULL OR trim(NEW.building_id) = '' THEN
    RAISE EXCEPTION 'VALIDATION' USING errcode = 'P0001';
  END IF;
  SELECT branch_id INTO v_bld_branch FROM public.indoor_buildings WHERE id = NEW.building_id;
  IF v_bld_branch IS NULL OR v_bld_branch <> NEW.branch_id THEN
    RAISE EXCEPTION 'VALIDATION' USING errcode = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_indoor_floors_building_branch ON public.indoor_floors;
CREATE TRIGGER trg_indoor_floors_building_branch
  BEFORE INSERT OR UPDATE OF branch_id, building_id ON public.indoor_floors
  FOR EACH ROW EXECUTE FUNCTION public.app_enforce_floor_building_branch();

-- =====================================================================
-- 4. INDOOR MAP VERSIONS (draft | saved | published | archived) & OBJECTS
-- =====================================================================
ALTER TABLE IF EXISTS public.indoor_map_versions
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS saved_by TEXT,
  ADD COLUMN IF NOT EXISTS min_corridor_width_meters DOUBLE PRECISION NOT NULL DEFAULT 1.5;

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.indoor_map_versions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.indoor_map_versions DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
  ALTER TABLE public.indoor_map_versions
    ADD CONSTRAINT indoor_map_versions_status_check
    CHECK (status IN ('draft', 'saved', 'published', 'archived'));
END $$;

ALTER TABLE IF EXISTS public.indoor_map_objects
  ADD COLUMN IF NOT EXISTS rotation_deg DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS elevation_meters DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- =====================================================================
-- 5. BRANCH DEPENDENCY CHECK, LIFECYCLE TRANSITIONS & SAFE DELETE RPCs
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_check_branch_dependencies(p_branch_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_buildings INTEGER := 0;
  v_floors INTEGER := 0;
  v_rooms INTEGER := 0;
  v_doctors INTEGER := 0;
  v_appointments INTEGER := 0;
  v_future_appointments INTEGER := 0;
  v_prescriptions INTEGER := 0;
  v_qrs INTEGER := 0;
  v_published_maps INTEGER := 0;
BEGIN
  PERFORM public.app_require_admin();
  SELECT count(*) INTO v_buildings FROM public.indoor_buildings WHERE branch_id = p_branch_id AND status <> 'deleted';
  SELECT count(*) INTO v_floors FROM public.indoor_floors WHERE branch_id = p_branch_id AND status <> 'deleted';
  SELECT count(*) INTO v_rooms FROM public.indoor_map_objects WHERE branch_id = p_branch_id AND object_type = 'room' AND is_active = TRUE;
  SELECT count(*) INTO v_doctors FROM public.doctors WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_appointments FROM public.appointments WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_future_appointments
    FROM public.appointments a
    JOIN public.time_slots s ON s.id = a.slot_id
    WHERE a.branch_id = p_branch_id
      AND a.status IN ('pending', 'confirmed')
      AND s.slot_date >= current_date;
  SELECT count(*) INTO v_prescriptions
    FROM public.prescriptions p
    JOIN public.appointments a ON a.id = p.appointment_id
    WHERE a.branch_id = p_branch_id;
  IF to_regclass('public.location_qr_codes') IS NOT NULL THEN
    SELECT count(*) INTO v_qrs FROM public.location_qr_codes WHERE branch_id = p_branch_id AND status = 'active';
  END IF;
  SELECT count(*) INTO v_published_maps FROM public.indoor_map_versions WHERE branch_id = p_branch_id AND status = 'published';

  RETURN jsonb_build_object(
    'buildings', v_buildings,
    'floors', v_floors,
    'rooms', v_rooms,
    'doctors', v_doctors,
    'appointments', v_appointments,
    'futureAppointments', v_future_appointments,
    'prescriptions', v_prescriptions,
    'qrs', v_qrs,
    'publishedMaps', v_published_maps,
    'canHardDelete', (v_buildings = 0 AND v_floors = 0 AND v_rooms = 0 AND v_doctors = 0 AND v_appointments = 0 AND v_prescriptions = 0 AND v_qrs = 0 AND v_published_maps = 0),
    'canSoftDelete', (v_future_appointments = 0)
  );
END $$;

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
  v_status TEXT := coalesce(nullif(trim(p_branch->>'status'), ''), CASE WHEN coalesce((p_branch->>'is_active')::boolean, true) THEN 'active' ELSE 'inactive' END);
  v_expected_ver INTEGER := nullif(p_branch->>'expected_location_version', '')::integer;
BEGIN
  PERFORM public.app_require_admin();
  IF nullif(trim(p_branch->>'name'), '') IS NULL OR nullif(trim(p_branch->>'address'), '') IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF lat IS NULL OR lng IS NULL OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 OR (lat = 0 AND lng = 0) THEN
    PERFORM public.app_fail('INVALID_COORDINATES');
  END IF;
  IF v_status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF v_code <> '' AND EXISTS (
    SELECT 1 FROM public.branches WHERE upper(code) = v_code AND status <> 'deleted' AND (bid IS NULL OR id <> bid)
  ) THEN
    PERFORM public.app_fail('NAME_TAKEN');
  END IF;

  SELECT full_name INTO who FROM public.profiles WHERE id = auth.uid();

  IF bid IS NOT NULL THEN
    SELECT * INTO old_b FROM public.branches WHERE id = bid FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
    IF v_expected_ver IS NOT NULL AND old_b.location_version <> v_expected_ver THEN
      PERFORM public.app_fail('CONFLICT');
    END IF;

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
      status = v_status,
      is_active = (v_status = 'active'),
      archived_at = CASE WHEN v_status = 'archived' THEN coalesce(archived_at, now()) WHEN v_status = 'active' THEN NULL ELSE archived_at END,
      deleted_at = CASE WHEN v_status = 'deleted' THEN coalesce(deleted_at, now()) WHEN v_status <> 'deleted' THEN NULL ELSE deleted_at END,
      location_version = location_version + 1,
      updated_by = auth.uid(),
      updated_at = now()
    WHERE id = bid
    RETURNING * INTO b;
  ELSE
    INSERT INTO public.branches(
      name, code, address, country, city, district, description, avatar_url,
      latitude, longitude, phone, emergency_phone, operating_hours, contact_email,
      status, is_active, updated_by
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
      v_status,
      (v_status = 'active'),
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
    coalesce(nullif(trim(p_reason), ''), CASE WHEN bid IS NULL THEN 'Tạo chi nhánh mới' ELSE 'Cập nhật chi nhánh' END)
  );

  PERFORM public.app_audit(
    'admin', 'update_branch', 'branch', b.id,
    CASE WHEN bid IS NOT NULL THEN to_jsonb(old_b) END,
    to_jsonb(b), p_reason
  );
  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_set_branch_status(
  p_branch_id TEXT,
  p_status TEXT,
  p_reason TEXT DEFAULT '',
  p_appointment_action TEXT DEFAULT 'keep',
  p_target_branch_id TEXT DEFAULT NULL
) RETURNS public.branches LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_b public.branches;
  b public.branches;
  r RECORD;
  why TEXT := coalesce(nullif(trim(p_reason), ''), 'Chuyển trạng thái chi nhánh sang ' || p_status);
BEGIN
  PERFORM public.app_require_admin();
  IF p_status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  SELECT * INTO old_b FROM public.branches WHERE id = p_branch_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  IF p_status IN ('inactive', 'archived') AND p_appointment_action = 'transfer' THEN
    IF p_target_branch_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_target_branch_id AND status = 'active' AND id <> p_branch_id) THEN
      PERFORM public.app_fail('VALIDATION');
    END IF;
    UPDATE public.appointments a SET branch_id = p_target_branch_id, updated_at = now()
    FROM public.time_slots s
    WHERE a.slot_id = s.id
      AND a.branch_id = p_branch_id
      AND a.status IN ('pending', 'confirmed')
      AND s.slot_date >= current_date;
  ELSIF p_status IN ('inactive', 'archived') AND p_appointment_action = 'cancel' THEN
    UPDATE public.appointments a SET status = 'cancelled', cancel_reason = why, updated_at = now()
    FROM public.time_slots s
    WHERE a.slot_id = s.id
      AND a.branch_id = p_branch_id
      AND a.status IN ('pending', 'confirmed')
      AND s.slot_date >= current_date;
  END IF;

  UPDATE public.branches SET
    status = p_status,
    is_active = (p_status = 'active'),
    archived_at = CASE WHEN p_status = 'archived' THEN now() WHEN p_status = 'active' THEN NULL ELSE archived_at END,
    deleted_at = CASE WHEN p_status = 'deleted' THEN now() WHEN p_status <> 'deleted' THEN NULL ELSE deleted_at END,
    location_version = location_version + 1,
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_branch_id
  RETURNING * INTO b;

  PERFORM public.app_audit('admin', 'set_branch_status', 'branch', b.id, to_jsonb(old_b), to_jsonb(b), why);
  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_delete_branch(
  p_branch_id TEXT,
  p_mode TEXT DEFAULT 'soft',
  p_reason TEXT DEFAULT ''
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  deps JSONB;
  old_b public.branches;
  why TEXT := coalesce(nullif(trim(p_reason), ''), 'Xóa chi nhánh');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_b FROM public.branches WHERE id = p_branch_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  deps := public.app_admin_check_branch_dependencies(p_branch_id);

  IF p_mode = 'hard' THEN
    IF NOT coalesce((deps->>'canHardDelete')::boolean, false) THEN
      PERFORM public.app_fail('IN_USE');
    END IF;
    DELETE FROM public.branches WHERE id = p_branch_id;
    PERFORM public.app_audit('admin', 'delete_branch', 'branch', p_branch_id, to_jsonb(old_b), NULL, why);
    RETURN jsonb_build_object('deleted', true, 'mode', 'hard');
  END IF;

  IF NOT coalesce((deps->>'canSoftDelete')::boolean, false) THEN
    PERFORM public.app_fail('IN_USE');
  END IF;

  UPDATE public.branches SET
    status = 'deleted',
    is_active = FALSE,
    deleted_at = now(),
    location_version = location_version + 1,
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_branch_id;

  PERFORM public.app_audit('admin', 'delete_branch', 'branch', p_branch_id, to_jsonb(old_b), jsonb_build_object('status', 'deleted'), why);
  RETURN jsonb_build_object('deleted', true, 'mode', 'soft');
END $$;

-- =====================================================================
-- 6. BUILDING & FLOOR LIFECYCLE, DEPENDENCY CHECK & CLONE RPCs
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_save_indoor_building(p_building JSONB)
RETURNS public.indoor_buildings LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  b public.indoor_buildings;
  bid TEXT := nullif(p_building->>'id', '');
  v_branch TEXT := nullif(trim(p_building->>'branch_id'), '');
  v_code TEXT := upper(trim(coalesce(p_building->>'code', '')));
  v_name TEXT := trim(coalesce(p_building->>'name', ''));
  v_status TEXT := coalesce(nullif(trim(p_building->>'status'), ''), CASE WHEN coalesce((p_building->>'is_active')::boolean, true) THEN 'active' ELSE 'inactive' END);
BEGIN
  PERFORM public.app_require_admin();
  IF v_branch IS NULL OR v_code = '' OR v_name = '' THEN PERFORM public.app_fail('VALIDATION'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = v_branch AND status <> 'deleted') THEN
    PERFORM public.app_fail('NOT_FOUND');
  END IF;
  IF v_status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  IF bid IS NOT NULL THEN
    UPDATE public.indoor_buildings SET
      code = v_code,
      name = v_name,
      zone_name = coalesce(trim(p_building->>'zone_name'), zone_name),
      description = coalesce(trim(p_building->>'description'), description),
      expected_floors = coalesce((p_building->>'expected_floors')::integer, expected_floors),
      display_info = coalesce(trim(p_building->>'display_info'), display_info),
      sort_order = coalesce((p_building->>'sort_order')::integer, sort_order),
      status = v_status,
      is_active = (v_status = 'active'),
      archived_at = CASE WHEN v_status = 'archived' THEN coalesce(archived_at, now()) WHEN v_status = 'active' THEN NULL ELSE archived_at END,
      deleted_at = CASE WHEN v_status = 'deleted' THEN coalesce(deleted_at, now()) WHEN v_status <> 'deleted' THEN NULL ELSE deleted_at END,
      updated_at = now()
    WHERE id = bid AND branch_id = v_branch
    RETURNING * INTO b;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  ELSE
    INSERT INTO public.indoor_buildings(
      id, branch_id, code, name, zone_name, description, expected_floors, display_info,
      sort_order, status, is_active
    ) VALUES (
      'bld-' || gen_random_uuid()::text, v_branch, v_code, v_name,
      coalesce(trim(p_building->>'zone_name'), ''),
      coalesce(trim(p_building->>'description'), ''),
      greatest(0, coalesce((p_building->>'expected_floors')::integer, 1)),
      coalesce(trim(p_building->>'display_info'), ''),
      coalesce((p_building->>'sort_order')::integer, (SELECT count(*) + 1 FROM public.indoor_buildings WHERE branch_id = v_branch)),
      v_status, (v_status = 'active')
    ) RETURNING * INTO b;
  END IF;

  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_check_building_dependencies(p_building_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_floors INTEGER := 0;
  v_rooms INTEGER := 0;
  v_nodes INTEGER := 0;
  v_edges INTEGER := 0;
  v_qrs INTEGER := 0;
  v_loc_qrs INTEGER := 0;
  v_doctors INTEGER := 0;
  v_appointments INTEGER := 0;
BEGIN
  PERFORM public.app_require_admin();
  SELECT count(*) INTO v_floors FROM public.indoor_floors WHERE building_id = p_building_id AND status <> 'deleted';
  SELECT count(*) INTO v_rooms FROM public.indoor_map_objects WHERE building_id = p_building_id AND object_type = 'room';
  SELECT count(*) INTO v_nodes FROM public.indoor_nav_nodes WHERE building_id = p_building_id;
  SELECT count(*) INTO v_edges FROM public.indoor_nav_edges e
    JOIN public.indoor_nav_nodes n ON n.id = e.from_node_id
    WHERE n.building_id = p_building_id;
  SELECT count(*) INTO v_qrs FROM public.indoor_qr_locations WHERE building_id = p_building_id AND is_active = TRUE;
  IF to_regclass('public.location_qr_codes') IS NOT NULL THEN
    SELECT count(*) INTO v_loc_qrs FROM public.location_qr_codes WHERE building_id = p_building_id AND status = 'active';
  END IF;
  IF to_regclass('public.doctor_location_assignments') IS NOT NULL THEN
    SELECT count(DISTINCT doctor_id) INTO v_doctors FROM public.doctor_location_assignments WHERE building_id = p_building_id AND status = 'active';
  END IF;
  SELECT count(*) INTO v_appointments
    FROM public.appointments a
    WHERE a.doctor_id::text IN (
      SELECT unnest(o.doctor_ids) FROM public.indoor_map_objects o WHERE o.building_id = p_building_id
    );

  v_qrs := v_qrs + v_loc_qrs;

  RETURN jsonb_build_object(
    'floors', v_floors,
    'rooms', v_rooms,
    'nodes', v_nodes,
    'edges', v_edges,
    'qrs', v_qrs,
    'doctors', v_doctors,
    'appointments', v_appointments,
    'canHardDelete', (v_floors = 0 AND v_rooms = 0 AND v_nodes = 0 AND v_edges = 0 AND v_qrs = 0 AND v_doctors = 0 AND v_appointments = 0)
  );
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_delete_building(
  p_building_id TEXT,
  p_mode TEXT DEFAULT 'soft',
  p_reason TEXT DEFAULT ''
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  deps JSONB;
  old_b public.indoor_buildings;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_b FROM public.indoor_buildings WHERE id = p_building_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  deps := public.app_admin_check_building_dependencies(p_building_id);
  IF p_mode = 'hard' THEN
    IF NOT coalesce((deps->>'canHardDelete')::boolean, false) THEN
      PERFORM public.app_fail('IN_USE');
    END IF;
    DELETE FROM public.indoor_buildings WHERE id = p_building_id;
    RETURN jsonb_build_object('deleted', true, 'mode', 'hard');
  END IF;

  UPDATE public.indoor_buildings SET status = 'deleted', is_active = FALSE, deleted_at = now(), updated_at = now()
  WHERE id = p_building_id;
  -- Keep child floors consistent (never leave active orphan floors under a deleted building)
  UPDATE public.indoor_floors SET status = 'archived', is_active = FALSE, archived_at = coalesce(archived_at, now()), updated_at = now()
  WHERE building_id = p_building_id AND status IN ('draft', 'active', 'inactive');
  RETURN jsonb_build_object('deleted', true, 'mode', 'soft');
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_save_indoor_floor(p_floor JSONB)
RETURNS public.indoor_floors LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  f public.indoor_floors;
  fid TEXT := nullif(p_floor->>'id', '');
  v_branch TEXT := nullif(trim(p_floor->>'branch_id'), '');
  v_building TEXT := nullif(trim(p_floor->>'building_id'), '');
  v_name TEXT := trim(coalesce(p_floor->>'name', ''));
  v_code TEXT := upper(trim(coalesce(p_floor->>'code', '')));
  v_num INTEGER := coalesce((p_floor->>'floor_number')::integer, 1);
  v_w DOUBLE PRECISION := (p_floor->>'width_meters')::double precision;
  v_h DOUBLE PRECISION := (p_floor->>'height_meters')::double precision;
  v_status TEXT := coalesce(nullif(trim(p_floor->>'status'), ''), CASE WHEN coalesce((p_floor->>'is_active')::boolean, true) THEN 'active' ELSE 'inactive' END);
BEGIN
  PERFORM public.app_require_admin();
  IF v_branch IS NULL OR v_building IS NULL OR v_name = '' OR v_w IS NULL OR v_w <= 0 OR v_h IS NULL OR v_h <= 0 THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  -- Strictly verify building belongs to the selected branch
  IF NOT EXISTS (SELECT 1 FROM public.indoor_buildings WHERE id = v_building AND branch_id = v_branch AND status <> 'deleted') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF v_code = '' THEN
    v_code := CASE WHEN v_num < 0 THEN 'B' || abs(v_num)::text WHEN v_num = 0 THEN 'G' ELSE 'F' || v_num::text END;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.indoor_floors
    WHERE building_id = v_building AND upper(trim(code)) = v_code AND status <> 'deleted' AND (fid IS NULL OR id <> fid)
  ) THEN
    PERFORM public.app_fail('NAME_TAKEN');
  END IF;

  IF fid IS NOT NULL THEN
    UPDATE public.indoor_floors SET
      building_id = v_building,
      code = v_code,
      floor_number = v_num,
      name = v_name,
      description = coalesce(trim(p_floor->>'description'), description),
      width_meters = v_w,
      height_meters = v_h,
      reference_image_uri = coalesce(p_floor->>'reference_image_uri', reference_image_uri),
      reference_image_opacity = coalesce((p_floor->>'reference_image_opacity')::double precision, reference_image_opacity),
      reference_scale = coalesce((p_floor->>'reference_scale')::double precision, reference_scale),
      calibration_unit = coalesce(nullif(trim(p_floor->>'calibration_unit'), ''), calibration_unit),
      pixels_per_meter = coalesce((p_floor->>'pixels_per_meter')::double precision, pixels_per_meter),
      grid_size_meters = coalesce((p_floor->>'grid_size_meters')::double precision, grid_size_meters),
      sort_order = coalesce((p_floor->>'sort_order')::integer, sort_order),
      status = v_status,
      is_active = (v_status = 'active'),
      archived_at = CASE WHEN v_status = 'archived' THEN coalesce(archived_at, now()) WHEN v_status = 'active' THEN NULL ELSE archived_at END,
      deleted_at = CASE WHEN v_status = 'deleted' THEN coalesce(deleted_at, now()) WHEN v_status <> 'deleted' THEN NULL ELSE deleted_at END,
      updated_at = now()
    WHERE id = fid AND branch_id = v_branch
    RETURNING * INTO f;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  ELSE
    INSERT INTO public.indoor_floors(
      id, branch_id, building_id, code, floor_number, name, description,
      width_meters, height_meters, reference_image_uri, reference_image_opacity, reference_scale,
      calibration_unit, pixels_per_meter, grid_size_meters, sort_order, status, is_active
    ) VALUES (
      'fl-' || gen_random_uuid()::text, v_branch, v_building, v_code, v_num, v_name,
      coalesce(trim(p_floor->>'description'), ''),
      v_w, v_h,
      coalesce(p_floor->>'reference_image_uri', ''),
      coalesce((p_floor->>'reference_image_opacity')::double precision, 0.45),
      coalesce((p_floor->>'reference_scale')::double precision, 1),
      coalesce(nullif(trim(p_floor->>'calibration_unit'), ''), 'm'),
      coalesce((p_floor->>'pixels_per_meter')::double precision, 20),
      coalesce((p_floor->>'grid_size_meters')::double precision, 1),
      coalesce((p_floor->>'sort_order')::integer, v_num),
      v_status, (v_status = 'active')
    ) RETURNING * INTO f;
  END IF;

  RETURN f;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_check_floor_dependencies(p_floor_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_rooms INTEGER := 0;
  v_objects INTEGER := 0;
  v_nodes INTEGER := 0;
  v_edges INTEGER := 0;
  v_qrs INTEGER := 0;
  v_loc_qrs INTEGER := 0;
  v_doctors INTEGER := 0;
  v_appointments INTEGER := 0;
BEGIN
  PERFORM public.app_require_admin();
  SELECT count(*) INTO v_rooms FROM public.indoor_map_objects WHERE floor_id = p_floor_id AND object_type = 'room';
  SELECT count(*) INTO v_objects FROM public.indoor_map_objects WHERE floor_id = p_floor_id;
  SELECT count(*) INTO v_nodes FROM public.indoor_nav_nodes WHERE floor_id = p_floor_id;
  SELECT count(*) INTO v_edges FROM public.indoor_nav_edges e
    JOIN public.indoor_nav_nodes n ON n.id = e.from_node_id
    WHERE n.floor_id = p_floor_id;
  SELECT count(*) INTO v_qrs FROM public.indoor_qr_locations WHERE floor_id = p_floor_id AND is_active = TRUE;
  IF to_regclass('public.location_qr_codes') IS NOT NULL THEN
    SELECT count(*) INTO v_loc_qrs FROM public.location_qr_codes WHERE floor_id = p_floor_id AND status = 'active';
  END IF;
  IF to_regclass('public.doctor_location_assignments') IS NOT NULL THEN
    SELECT count(DISTINCT doctor_id) INTO v_doctors FROM public.doctor_location_assignments WHERE floor_id = p_floor_id AND status = 'active';
  END IF;
  SELECT count(*) INTO v_appointments
    FROM public.appointments a
    WHERE a.doctor_id::text IN (
      SELECT unnest(o.doctor_ids) FROM public.indoor_map_objects o WHERE o.floor_id = p_floor_id
    );

  v_qrs := v_qrs + v_loc_qrs;

  RETURN jsonb_build_object(
    'rooms', v_rooms,
    'objects', v_objects,
    'nodes', v_nodes,
    'edges', v_edges,
    'qrs', v_qrs,
    'doctors', v_doctors,
    'appointments', v_appointments,
    'canHardDelete', (v_objects = 0 AND v_nodes = 0 AND v_edges = 0 AND v_qrs = 0 AND v_doctors = 0 AND v_appointments = 0)
  );
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_delete_floor(
  p_floor_id TEXT,
  p_mode TEXT DEFAULT 'soft',
  p_reason TEXT DEFAULT ''
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  deps JSONB;
BEGIN
  PERFORM public.app_require_admin();
  IF NOT EXISTS (SELECT 1 FROM public.indoor_floors WHERE id = p_floor_id) THEN
    PERFORM public.app_fail('NOT_FOUND');
  END IF;
  deps := public.app_admin_check_floor_dependencies(p_floor_id);
  IF p_mode = 'hard' THEN
    IF NOT coalesce((deps->>'canHardDelete')::boolean, false) THEN
      PERFORM public.app_fail('IN_USE');
    END IF;
    DELETE FROM public.indoor_floors WHERE id = p_floor_id;
    RETURN jsonb_build_object('deleted', true, 'mode', 'hard');
  END IF;
  UPDATE public.indoor_floors SET status = 'deleted', is_active = FALSE, deleted_at = now(), updated_at = now()
  WHERE id = p_floor_id;
  RETURN jsonb_build_object('deleted', true, 'mode', 'soft');
END $$;

-- =====================================================================
-- 7. UPDATE MAP DRAFT/SAVED/PUBLISHED RPCs
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_save_indoor_draft(
  p_version_id TEXT,
  p_expected_updated_at TIMESTAMPTZ,
  p_objects JSONB,
  p_nodes JSONB,
  p_edges JSONB,
  p_title TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_mark_saved BOOLEAN DEFAULT TRUE
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status NOT IN ('draft', 'saved') THEN PERFORM public.app_fail('INDOOR_VERSION_LOCKED'); END IF;
  IF p_expected_updated_at IS NOT NULL AND v.updated_at <> p_expected_updated_at THEN
    PERFORM public.app_fail('CONFLICT');
  END IF;

  DELETE FROM public.indoor_nav_edges WHERE map_version_id = p_version_id;
  DELETE FROM public.indoor_nav_nodes WHERE map_version_id = p_version_id;
  DELETE FROM public.indoor_map_objects WHERE map_version_id = p_version_id;

  INSERT INTO public.indoor_map_objects(
    id, map_version_id, branch_id, building_id, floor_id, object_type,
    x, y, width, height, rotation_deg, elevation_meters, metadata,
    code, name, department, specialty_id, doctor_ids, service_tags, description,
    is_walkable, is_restricted, is_active, is_visible, entry_node_id, sort_order
  )
  SELECT
    o->>'id', p_version_id, v.branch_id, o->>'building_id', o->>'floor_id', o->>'object_type',
    (o->>'x')::double precision, (o->>'y')::double precision,
    (o->>'width')::double precision, (o->>'height')::double precision,
    coalesce((o->>'rotation_deg')::double precision, 0),
    CASE WHEN nullif(o->>'elevation_meters', '') IS NOT NULL THEN (o->>'elevation_meters')::double precision ELSE NULL END,
    coalesce(o->'metadata', '{}'::jsonb),
    coalesce(o->>'code', ''), coalesce(o->>'name', ''), coalesce(o->>'department', ''),
    nullif(o->>'specialty_id', ''),
    coalesce(ARRAY(SELECT jsonb_array_elements_text(o->'doctor_ids')), '{}'),
    coalesce(ARRAY(SELECT jsonb_array_elements_text(o->'service_tags')), '{}'),
    coalesce(o->>'description', ''),
    coalesce((o->>'is_walkable')::boolean, false),
    coalesce((o->>'is_restricted')::boolean, false),
    coalesce((o->>'is_active')::boolean, true),
    coalesce((o->>'is_visible')::boolean, true),
    nullif(o->>'entry_node_id', ''),
    coalesce((o->>'sort_order')::integer, 1)
  FROM jsonb_array_elements(coalesce(p_objects, '[]'::jsonb)) AS o;

  INSERT INTO public.indoor_nav_nodes(
    id, map_version_id, branch_id, building_id, floor_id,
    x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active
  )
  SELECT
    n->>'id', p_version_id, v.branch_id, n->>'building_id', n->>'floor_id',
    (n->>'x')::double precision, (n->>'y')::double precision,
    n->>'node_type', coalesce(n->>'label', ''),
    nullif(n->>'room_id', ''), nullif(n->>'connector_group_id', ''),
    coalesce((n->>'is_public_start')::boolean, false),
    coalesce((n->>'is_active')::boolean, true)
  FROM jsonb_array_elements(coalesce(p_nodes, '[]'::jsonb)) AS n;

  INSERT INTO public.indoor_nav_edges(
    id, map_version_id, branch_id, from_node_id, to_node_id,
    distance_meters, edge_type, is_bidirectional, is_open, closed_reason,
    wheelchair_accessible, is_restricted, restriction_note
  )
  SELECT
    e->>'id', p_version_id, v.branch_id, e->>'from_node_id', e->>'to_node_id',
    (e->>'distance_meters')::double precision, e->>'edge_type',
    coalesce((e->>'is_bidirectional')::boolean, true),
    coalesce((e->>'is_open')::boolean, true),
    coalesce(e->>'closed_reason', ''),
    coalesce((e->>'wheelchair_accessible')::boolean, true),
    coalesce((e->>'is_restricted')::boolean, false),
    coalesce(e->>'restriction_note', '')
  FROM jsonb_array_elements(coalesce(p_edges, '[]'::jsonb)) AS e;

  UPDATE public.indoor_map_versions SET
    title = coalesce(nullif(trim(p_title), ''), title),
    notes = coalesce(p_notes, notes),
    status = CASE WHEN coalesce(p_mark_saved, TRUE) THEN 'saved' ELSE status END,
    saved_at = CASE WHEN coalesce(p_mark_saved, TRUE) THEN now() ELSE saved_at END,
    saved_by = CASE WHEN coalesce(p_mark_saved, TRUE) THEN auth.uid()::text ELSE saved_by END,
    updated_at = now()
  WHERE id = p_version_id;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_publish_indoor_map(
  p_version_id TEXT,
  p_expected_updated_at TIMESTAMPTZ
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status NOT IN ('draft', 'saved', 'archived') THEN PERFORM public.app_fail('INDOOR_VERSION_LOCKED'); END IF;
  IF p_expected_updated_at IS NOT NULL AND v.updated_at <> p_expected_updated_at THEN
    PERFORM public.app_fail('CONFLICT');
  END IF;

  UPDATE public.indoor_map_versions SET
    status = 'archived',
    archived_at = now(),
    updated_at = now()
  WHERE branch_id = v.branch_id AND status = 'published' AND id <> p_version_id;

  UPDATE public.indoor_map_versions SET
    status = 'published',
    archived_at = NULL,
    published_by = auth.uid()::text,
    published_at = now(),
    updated_at = now()
  WHERE id = p_version_id;
END $$;

-- =====================================================================
-- 8. GRANTS FOR NEW RPCs
-- =====================================================================
REVOKE EXECUTE ON FUNCTION public.app_admin_check_branch_dependencies(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_check_branch_dependencies(TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_set_branch_status(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_set_branch_status(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_delete_branch(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_delete_branch(TEXT, TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_check_building_dependencies(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_check_building_dependencies(TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_delete_building(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_delete_building(TEXT, TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_check_floor_dependencies(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_check_floor_dependencies(TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_delete_floor(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_delete_floor(TEXT, TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_save_indoor_draft(TEXT, TIMESTAMPTZ, JSONB, JSONB, JSONB, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_save_indoor_draft(TEXT, TIMESTAMPTZ, JSONB, JSONB, JSONB, TEXT, TEXT, BOOLEAN) TO authenticated;

COMMIT;
