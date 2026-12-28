-- =====================================================================
-- Migration 007: Da Nang Indoor Map Enhancements
-- - Floor ceiling height (ceiling_height_meters) for 2D/3D shared geometry
-- - Object lock (is_locked), custom color, icon, linked_floor_id, verification_status
-- - Version verification_status ('sample' | 'draft' | 'verified')
-- - Complete Row Level Security across ALL indoor tables (Admin full access;
--   Patient & Doctor read PUBLISHED versions only; zero access to drafts)
-- - Updated RPCs (app_admin_save_indoor_floor, app_admin_save_indoor_draft)
--
-- Safe, idempotent PostgreSQL / Supabase migration.
-- Preserves all existing tables, foreign keys, and production data.
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. FLOOR CEILING HEIGHT & VERIFICATION STATUS
-- =====================================================================
ALTER TABLE IF EXISTS public.indoor_floors
  ADD COLUMN IF NOT EXISTS ceiling_height_meters DOUBLE PRECISION NOT NULL DEFAULT 3.5,
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'draft';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_floors_ceiling_height_check') THEN
    ALTER TABLE public.indoor_floors
      ADD CONSTRAINT indoor_floors_ceiling_height_check
      CHECK (ceiling_height_meters > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_floors_verification_status_check') THEN
    ALTER TABLE public.indoor_floors
      ADD CONSTRAINT indoor_floors_verification_status_check
      CHECK (verification_status IN ('sample', 'draft', 'verified'));
  END IF;
END $$;

-- =====================================================================
-- 2. MAP VERSION VERIFICATION STATUS
-- =====================================================================
ALTER TABLE IF EXISTS public.indoor_map_versions
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'draft';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_map_versions_verification_status_check') THEN
    ALTER TABLE public.indoor_map_versions
      ADD CONSTRAINT indoor_map_versions_verification_status_check
      CHECK (verification_status IN ('sample', 'draft', 'verified'));
  END IF;
END $$;

-- =====================================================================
-- 3. MAP OBJECT EXTENDED PROPERTIES (Lock, Color, Icon, Linked Floor, Verification)
-- =====================================================================
ALTER TABLE IF EXISTS public.indoor_map_objects
  ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS icon TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS linked_floor_id TEXT REFERENCES public.indoor_floors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'indoor_map_objects_verification_status_check') THEN
    ALTER TABLE public.indoor_map_objects
      ADD CONSTRAINT indoor_map_objects_verification_status_check
      CHECK (verification_status IN ('sample', 'draft', 'verified'));
  END IF;
END $$;

-- =====================================================================
-- 4. COMPLETE RLS POLICIES FOR ALL INDOOR TABLES
--    - Admin: read all (draft/saved/published/archived)
--    - Patient & Doctor: read PUBLISHED map data & active structure ONLY
--    - Direct table writes revoked from anon/authenticated; writes via Admin RPCs only
-- =====================================================================
ALTER TABLE public.indoor_buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_floors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_map_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_map_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_nav_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_nav_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_qr_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indoor_map_change_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- indoor_buildings
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_buildings' AND policyname = 'indoor_buildings_read_active_or_admin'
  ) THEN
    CREATE POLICY indoor_buildings_read_active_or_admin ON public.indoor_buildings
      FOR SELECT TO authenticated
      USING (
        is_active = TRUE
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      );
  END IF;

  -- indoor_floors
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_floors' AND policyname = 'indoor_floors_read_active_or_admin'
  ) THEN
    CREATE POLICY indoor_floors_read_active_or_admin ON public.indoor_floors
      FOR SELECT TO authenticated
      USING (
        is_active = TRUE
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      );
  END IF;

  -- indoor_map_objects (strictly published versions for non-admin)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_map_objects' AND policyname = 'indoor_objects_read_published_or_admin'
  ) THEN
    CREATE POLICY indoor_objects_read_published_or_admin ON public.indoor_map_objects
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.indoor_map_versions v
          WHERE v.id = map_version_id AND v.status = 'published'
        )
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      );
  END IF;

  -- indoor_nav_nodes (strictly published versions for non-admin)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_nav_nodes' AND policyname = 'indoor_nodes_read_published_or_admin'
  ) THEN
    CREATE POLICY indoor_nodes_read_published_or_admin ON public.indoor_nav_nodes
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.indoor_map_versions v
          WHERE v.id = map_version_id AND v.status = 'published'
        )
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      );
  END IF;

  -- indoor_nav_edges (strictly published versions for non-admin)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_nav_edges' AND policyname = 'indoor_edges_read_published_or_admin'
  ) THEN
    CREATE POLICY indoor_edges_read_published_or_admin ON public.indoor_nav_edges
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.indoor_map_versions v
          WHERE v.id = map_version_id AND v.status = 'published'
        )
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      );
  END IF;

  -- indoor_qr_locations (strictly published & active for non-admin)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_qr_locations' AND policyname = 'indoor_qr_read_published_or_admin'
  ) THEN
    CREATE POLICY indoor_qr_read_published_or_admin ON public.indoor_qr_locations
      FOR SELECT TO authenticated
      USING (
        (
          is_active = TRUE
          AND EXISTS (
            SELECT 1 FROM public.indoor_map_versions v
            WHERE v.id = map_version_id AND v.status = 'published'
          )
        )
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      );
  END IF;

  -- indoor_map_change_history (admin only)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_map_change_history' AND policyname = 'indoor_history_admin_only'
  ) THEN
    CREATE POLICY indoor_history_admin_only ON public.indoor_map_change_history
      FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));
  END IF;
END $$;

-- =====================================================================
-- 5. UPDATE RPCs TO PERSIST NEW COLUMNS
-- =====================================================================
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
  v_ceiling DOUBLE PRECISION := coalesce((p_floor->>'ceiling_height_meters')::double precision, 3.5);
  v_status TEXT := coalesce(nullif(trim(p_floor->>'status'), ''), CASE WHEN coalesce((p_floor->>'is_active')::boolean, true) THEN 'active' ELSE 'inactive' END);
  v_ver_status TEXT := coalesce(nullif(trim(p_floor->>'verification_status'), ''), 'draft');
BEGIN
  PERFORM public.app_require_admin();
  IF v_branch IS NULL OR v_building IS NULL OR v_name = '' OR v_w IS NULL OR v_w <= 0 OR v_h IS NULL OR v_h <= 0 OR v_ceiling <= 0 THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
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
      ceiling_height_meters = v_ceiling,
      reference_image_uri = coalesce(p_floor->>'reference_image_uri', reference_image_uri),
      reference_image_opacity = coalesce((p_floor->>'reference_image_opacity')::double precision, reference_image_opacity),
      reference_scale = coalesce((p_floor->>'reference_scale')::double precision, reference_scale),
      calibration_unit = coalesce(nullif(trim(p_floor->>'calibration_unit'), ''), calibration_unit),
      pixels_per_meter = coalesce((p_floor->>'pixels_per_meter')::double precision, pixels_per_meter),
      grid_size_meters = coalesce((p_floor->>'grid_size_meters')::double precision, grid_size_meters),
      verification_status = v_ver_status,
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
      width_meters, height_meters, ceiling_height_meters, reference_image_uri, reference_image_opacity, reference_scale,
      calibration_unit, pixels_per_meter, grid_size_meters, verification_status, sort_order, status, is_active
    ) VALUES (
      'fl-' || gen_random_uuid()::text, v_branch, v_building, v_code, v_num, v_name,
      coalesce(trim(p_floor->>'description'), ''),
      v_w, v_h, v_ceiling,
      coalesce(p_floor->>'reference_image_uri', ''),
      coalesce((p_floor->>'reference_image_opacity')::double precision, 0.45),
      coalesce((p_floor->>'reference_scale')::double precision, 1),
      coalesce(nullif(trim(p_floor->>'calibration_unit'), ''), 'm'),
      coalesce((p_floor->>'pixels_per_meter')::double precision, 20),
      coalesce((p_floor->>'grid_size_meters')::double precision, 1),
      v_ver_status,
      coalesce((p_floor->>'sort_order')::integer, v_num),
      v_status, (v_status = 'active')
    ) RETURNING * INTO f;
  END IF;

  RETURN f;
END $$;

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
    is_walkable, is_restricted, is_active, is_visible, is_locked, color, icon, linked_floor_id, verification_status,
    entry_node_id, sort_order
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
    coalesce((o->>'is_locked')::boolean, false),
    coalesce(o->>'color', ''),
    coalesce(o->>'icon', ''),
    nullif(o->>'linked_floor_id', ''),
    coalesce(nullif(trim(o->>'verification_status'), ''), 'draft'),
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

COMMIT;
