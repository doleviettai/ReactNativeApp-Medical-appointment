-- =====================================================================
-- Migration 006: Doctor Location Assignments (Branch -> Building -> Floor -> Room),
-- Strict Published-Map Room Integrity, Multi-Location Support, and Audit Logging.
--
-- Safe, idempotent PostgreSQL / Supabase migration.
-- Preserves all existing tables, foreign keys, and production data.
-- Contains ZERO mock/fake data.
--
-- Rollback guide (if ever needed):
--   DROP FUNCTION IF EXISTS public.app_admin_delete_doctor_assignment(text, text);
--   DROP FUNCTION IF EXISTS public.app_admin_save_doctor_assignment(jsonb);
--   DROP TRIGGER IF EXISTS trg_doctor_assignment_integrity ON public.doctor_location_assignments;
--   DROP FUNCTION IF EXISTS public.app_enforce_doctor_assignment_integrity();
--   DROP TABLE IF EXISTS public.doctor_location_assignments;
--   ALTER TABLE public.doctors DROP COLUMN IF EXISTS room_object_id;
--   ALTER TABLE public.doctors DROP COLUMN IF EXISTS floor_id;
--   ALTER TABLE public.doctors DROP COLUMN IF EXISTS building_id;
-- =====================================================================

BEGIN;

-- 1. Extend public.doctors with structured primary location references (nullable for backwards compatibility)
ALTER TABLE IF EXISTS public.doctors
  ADD COLUMN IF NOT EXISTS building_id TEXT REFERENCES public.indoor_buildings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS floor_id TEXT REFERENCES public.indoor_floors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_object_id TEXT;

CREATE INDEX IF NOT EXISTS idx_doctors_location
  ON public.doctors (branch_id, building_id, floor_id)
  WHERE branch_id IS NOT NULL;

-- 2. Create doctor_location_assignments for multi-branch / multi-room / rotational schedules
CREATE TABLE IF NOT EXISTS public.doctor_location_assignments (
  id TEXT PRIMARY KEY DEFAULT 'dla-' || gen_random_uuid()::text,
  doctor_id UUID NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  building_id TEXT NOT NULL REFERENCES public.indoor_buildings(id) ON DELETE RESTRICT,
  floor_id TEXT NOT NULL REFERENCES public.indoor_floors(id) ON DELETE RESTRICT,
  room_object_id TEXT NOT NULL,
  room_code TEXT NOT NULL DEFAULT '',
  room_name TEXT NOT NULL DEFAULT '',
  schedule_note TEXT NOT NULL DEFAULT '',
  effective_from DATE,
  effective_to DATE,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_doctor_loc_assign_doctor
  ON public.doctor_location_assignments (doctor_id, status, is_primary DESC);
CREATE INDEX IF NOT EXISTS idx_doctor_loc_assign_room
  ON public.doctor_location_assignments (branch_id, building_id, floor_id, room_object_id)
  WHERE status = 'active';

-- 3. Strict integrity trigger: Branch -> Building -> Floor -> Published Map Active Room
CREATE OR REPLACE FUNCTION public.app_enforce_doctor_assignment_integrity()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_bld_branch TEXT;
  v_fl_branch TEXT;
  v_fl_building TEXT;
BEGIN
  SELECT branch_id INTO v_bld_branch
    FROM public.indoor_buildings WHERE id = NEW.building_id AND status <> 'deleted';
  IF v_bld_branch IS NULL OR v_bld_branch <> NEW.branch_id THEN
    RAISE EXCEPTION 'VALIDATION' USING errcode = 'P0001';
  END IF;

  SELECT branch_id, building_id INTO v_fl_branch, v_fl_building
    FROM public.indoor_floors WHERE id = NEW.floor_id AND status <> 'deleted';
  IF v_fl_branch IS NULL OR v_fl_branch <> NEW.branch_id OR v_fl_building <> NEW.building_id THEN
    RAISE EXCEPTION 'VALIDATION' USING errcode = 'P0001';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_doctor_assignment_integrity ON public.doctor_location_assignments;
CREATE TRIGGER trg_doctor_assignment_integrity
  BEFORE INSERT OR UPDATE OF branch_id, building_id, floor_id ON public.doctor_location_assignments
  FOR EACH ROW EXECUTE FUNCTION public.app_enforce_doctor_assignment_integrity();

-- 4. RLS Policies (authenticated read active; admin reads all; writes via RPC only)
ALTER TABLE public.doctor_location_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.doctor_location_assignments FROM anon, authenticated;
GRANT SELECT ON public.doctor_location_assignments TO authenticated;

DROP POLICY IF EXISTS app_read ON public.doctor_location_assignments;
CREATE POLICY app_read ON public.doctor_location_assignments FOR SELECT TO authenticated
  USING (
    public.has_required_aal() AND (
      status = 'active'
      OR public.is_admin()
      OR doctor_id IN (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
    )
  );

-- 5. Admin RPC: Save doctor location assignment (validates published map + active room + hierarchy)
CREATE OR REPLACE FUNCTION public.app_admin_save_doctor_assignment(p_input JSONB)
RETURNS public.doctor_location_assignments LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id TEXT := nullif(trim(p_input->>'id'), '');
  v_doctor_id UUID := (p_input->>'doctor_id')::uuid;
  v_branch_id TEXT := nullif(trim(p_input->>'branch_id'), '');
  v_building_id TEXT := nullif(trim(p_input->>'building_id'), '');
  v_floor_id TEXT := nullif(trim(p_input->>'floor_id'), '');
  v_room_object_id TEXT := nullif(trim(p_input->>'room_object_id'), '');
  v_is_primary BOOLEAN := coalesce((p_input->>'is_primary')::boolean, false);
  v_status TEXT := coalesce(nullif(trim(p_input->>'status'), ''), 'active');
  v_pub_ver_id TEXT;
  v_room public.indoor_map_objects;
  v_res public.doctor_location_assignments;
BEGIN
  PERFORM public.app_require_admin();
  IF v_doctor_id IS NULL OR v_branch_id IS NULL OR v_building_id IS NULL OR v_floor_id IS NULL OR v_room_object_id IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.doctors WHERE id = v_doctor_id) THEN
    PERFORM public.app_fail('NOT_FOUND');
  END IF;

  -- Require published indoor map for the branch
  SELECT id INTO v_pub_ver_id
    FROM public.indoor_map_versions
    WHERE branch_id = v_branch_id AND status = 'published'
    ORDER BY version_number DESC LIMIT 1;
  IF v_pub_ver_id IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  -- Require active room object on that published map matching branch, building, floor, and entry_node_id
  SELECT * INTO v_room
    FROM public.indoor_map_objects
    WHERE id = v_room_object_id
      AND map_version_id = v_pub_ver_id
      AND branch_id = v_branch_id
      AND building_id = v_building_id
      AND floor_id = v_floor_id
      AND object_type = 'room'
      AND is_active = TRUE
      AND entry_node_id IS NOT NULL;
  IF NOT FOUND THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  IF v_is_primary THEN
    UPDATE public.doctor_location_assignments
      SET is_primary = FALSE, updated_at = now()
      WHERE doctor_id = v_doctor_id AND (v_id IS NULL OR id <> v_id) AND is_primary = TRUE;
  END IF;

  IF v_id IS NOT NULL THEN
    UPDATE public.doctor_location_assignments SET
      branch_id = v_branch_id,
      building_id = v_building_id,
      floor_id = v_floor_id,
      room_object_id = v_room.id,
      room_code = v_room.code,
      room_name = v_room.name,
      schedule_note = coalesce(trim(p_input->>'schedule_note'), schedule_note),
      effective_from = CASE WHEN nullif(trim(p_input->>'effective_from'), '') IS NOT NULL THEN (p_input->>'effective_from')::date ELSE NULL END,
      effective_to = CASE WHEN nullif(trim(p_input->>'effective_to'), '') IS NOT NULL THEN (p_input->>'effective_to')::date ELSE NULL END,
      is_primary = v_is_primary,
      status = v_status,
      updated_at = now()
    WHERE id = v_id AND doctor_id = v_doctor_id
    RETURNING * INTO v_res;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  ELSE
    INSERT INTO public.doctor_location_assignments(
      doctor_id, branch_id, building_id, floor_id, room_object_id, room_code, room_name,
      schedule_note, effective_from, effective_to, is_primary, status, created_by
    ) VALUES (
      v_doctor_id, v_branch_id, v_building_id, v_floor_id, v_room.id, v_room.code, v_room.name,
      coalesce(trim(p_input->>'schedule_note'), ''),
      CASE WHEN nullif(trim(p_input->>'effective_from'), '') IS NOT NULL THEN (p_input->>'effective_from')::date ELSE NULL END,
      CASE WHEN nullif(trim(p_input->>'effective_to'), '') IS NOT NULL THEN (p_input->>'effective_to')::date ELSE NULL END,
      v_is_primary, v_status, auth.uid()
    ) RETURNING * INTO v_res;
  END IF;

  -- Sync primary location back onto public.doctors so all existing views & QR triggers stay consistent
  IF v_is_primary AND v_status = 'active' THEN
    UPDATE public.doctors SET
      branch_id = v_branch_id,
      building_id = v_building_id,
      floor_id = v_floor_id,
      room_object_id = v_room.id,
      room = v_room.code
    WHERE id = v_doctor_id;
  END IF;

  PERFORM public.app_audit(
    'admin', 'update_doctor_location', 'doctor_location_assignment', v_res.id,
    NULL, to_jsonb(v_res), coalesce(trim(p_input->>'schedule_note'), 'Phân công phòng khám bác sĩ')
  );
  RETURN v_res;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_delete_doctor_assignment(p_id TEXT, p_reason TEXT DEFAULT '')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_a public.doctor_location_assignments;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_a FROM public.doctor_location_assignments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  DELETE FROM public.doctor_location_assignments WHERE id = p_id;
  PERFORM public.app_audit('admin', 'delete_doctor_location', 'doctor_location_assignment', p_id, to_jsonb(old_a), NULL, coalesce(trim(p_reason), 'Xóa phân công phòng khám'));
  RETURN jsonb_build_object('deleted', true);
END $$;

REVOKE EXECUTE ON FUNCTION public.app_admin_save_doctor_assignment(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_save_doctor_assignment(JSONB) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.app_admin_delete_doctor_assignment(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_delete_doctor_assignment(TEXT, TEXT) TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'doctor_location_assignments'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.doctor_location_assignments;
    END IF;
  END IF;
END $$;

COMMIT;
