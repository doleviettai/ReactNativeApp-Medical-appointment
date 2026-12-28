-- =====================================================================
-- Migration 008: Full Admin Permissions, RLS/MFA Integrity, RPC Overload
-- Cleanup, Non-Destructive Draft Save, Strict Publish Validation,
-- Multi-Table Delete Safety & QR Lifecycle Hardening
-- =====================================================================

-- 1. STORAGE POLICIES: Ensure Admins have full SELECT/INSERT/UPDATE/DELETE
-- on floorplans bucket (fixes 403 on upsert/overwrite).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'storage' AND tablename = 'objects') THEN
    DROP POLICY IF EXISTS floorplans_admin_update ON storage.objects;
    CREATE POLICY floorplans_admin_update
      ON storage.objects FOR UPDATE
      TO authenticated
      USING (bucket_id = 'floorplans' AND public.is_admin())
      WITH CHECK (bucket_id = 'floorplans' AND public.is_admin());
  END IF;
END $$;

-- 2. RLS HARDENING: Drop overly permissive non-MFA / unfiltered SELECT policies
-- from earlier setup/migrations and ensure:
-- - Admin (public.is_admin() which enforces role='admin' + has_required_aal())
--   has FULL SELECT/INSERT/UPDATE/DELETE on all indoor & QR tables.
-- - Non-admin authenticated users require public.has_required_aal() and can
--   ONLY read active/published records (never drafts, inactive, or deleted).
DO $$
DECLARE
  t TEXT;
  pol TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'indoor_buildings', 'indoor_floors', 'indoor_map_versions',
    'indoor_map_objects', 'indoor_nav_nodes', 'indoor_nav_edges',
    'indoor_qr_locations'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      -- Drop legacy unfiltered policies
      FOREACH pol IN ARRAY ARRAY[
        'app_read',
        t || '_select_authenticated',
        'indoor_buildings_select_authenticated',
        'indoor_floors_select_authenticated',
        'indoor_map_versions_select_authenticated',
        'indoor_map_objects_select_authenticated',
        'indoor_nav_nodes_select_authenticated',
        'indoor_nav_edges_select_authenticated',
        'indoor_qr_locations_select_authenticated',
        'indoor_versions_admin_write'
      ] LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol, t);
      END LOOP;

      -- Ensure Admin full write policy (SELECT/INSERT/UPDATE/DELETE)
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_admin_all', t);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())',
        t || '_admin_all', t
      );
    END IF;
  END LOOP;

  -- Non-admin read policies with MFA (has_required_aal()) and strict active/published filters
  IF to_regclass('public.indoor_buildings') IS NOT NULL THEN
    CREATE POLICY indoor_buildings_select_authenticated ON public.indoor_buildings
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (public.has_required_aal() AND is_active = TRUE AND coalesce(status, 'active') = 'active')
      );
  END IF;

  IF to_regclass('public.indoor_floors') IS NOT NULL THEN
    CREATE POLICY indoor_floors_select_authenticated ON public.indoor_floors
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (public.has_required_aal() AND is_active = TRUE AND coalesce(status, 'active') = 'active')
      );
  END IF;

  IF to_regclass('public.indoor_map_versions') IS NOT NULL THEN
    CREATE POLICY indoor_map_versions_select_authenticated ON public.indoor_map_versions
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (public.has_required_aal() AND status = 'published')
      );
  END IF;

  IF to_regclass('public.indoor_map_objects') IS NOT NULL THEN
    CREATE POLICY indoor_map_objects_select_authenticated ON public.indoor_map_objects
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (
          public.has_required_aal()
          AND is_active = TRUE
          AND EXISTS (
            SELECT 1 FROM public.indoor_map_versions v
            WHERE v.id = map_version_id AND v.status = 'published'
          )
        )
      );
  END IF;

  IF to_regclass('public.indoor_nav_nodes') IS NOT NULL THEN
    CREATE POLICY indoor_nav_nodes_select_authenticated ON public.indoor_nav_nodes
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (
          public.has_required_aal()
          AND is_active = TRUE
          AND EXISTS (
            SELECT 1 FROM public.indoor_map_versions v
            WHERE v.id = map_version_id AND v.status = 'published'
          )
        )
      );
  END IF;

  IF to_regclass('public.indoor_nav_edges') IS NOT NULL THEN
    CREATE POLICY indoor_nav_edges_select_authenticated ON public.indoor_nav_edges
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (
          public.has_required_aal()
          AND EXISTS (
            SELECT 1 FROM public.indoor_map_versions v
            WHERE v.id = map_version_id AND v.status = 'published'
          )
        )
      );
  END IF;

  IF to_regclass('public.indoor_qr_locations') IS NOT NULL THEN
    CREATE POLICY indoor_qr_locations_select_authenticated ON public.indoor_qr_locations
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (
          public.has_required_aal()
          AND is_active = TRUE
          AND EXISTS (
            SELECT 1 FROM public.indoor_map_versions v
            WHERE v.id = map_version_id AND v.status = 'published'
          )
        )
      );
  END IF;
END $$;

-- 3. DROP LEGACY 7-ARG OVERLOAD OF app_admin_save_indoor_draft
DROP FUNCTION IF EXISTS public.app_admin_save_indoor_draft(TEXT, TIMESTAMPTZ, JSONB, JSONB, JSONB, TEXT, TEXT);

-- 4. NON-DESTRUCTIVE app_admin_save_indoor_draft (UPSERT nodes so ON DELETE CASCADE
-- NEVER wipes indoor_qr_locations; validates branch ownership & size cap).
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
  v_obj_count INT := jsonb_array_length(coalesce(p_objects, '[]'::jsonb));
  v_node_count INT := jsonb_array_length(coalesce(p_nodes, '[]'::jsonb));
  v_edge_count INT := jsonb_array_length(coalesce(p_edges, '[]'::jsonb));
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status NOT IN ('draft', 'saved') THEN PERFORM public.app_fail('INDOOR_VERSION_LOCKED'); END IF;
  IF p_expected_updated_at IS NOT NULL AND v.updated_at <> p_expected_updated_at THEN
    PERFORM public.app_fail('CONFLICT');
  END IF;
  IF v_obj_count + v_node_count + v_edge_count > 5000 THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  -- Validate that all referenced buildings and floors belong to this branch
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(p_objects, '[]'::jsonb)) AS o
    WHERE NOT EXISTS (
      SELECT 1 FROM public.indoor_floors fl
      WHERE fl.id = o->>'floor_id' AND fl.branch_id = v.branch_id
    )
  ) THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(p_nodes, '[]'::jsonb)) AS n
    WHERE NOT EXISTS (
      SELECT 1 FROM public.indoor_floors fl
      WHERE fl.id = n->>'floor_id' AND fl.branch_id = v.branch_id
    )
  ) THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  -- Replace edges first (no FK children)
  DELETE FROM public.indoor_nav_edges WHERE map_version_id = p_version_id;

  -- Upsert surviving nodes first, then delete ONLY removed nodes (preserves indoor_qr_locations!)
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
  FROM jsonb_array_elements(coalesce(p_nodes, '[]'::jsonb)) AS n
  ON CONFLICT (id) DO UPDATE SET
    building_id = EXCLUDED.building_id,
    floor_id = EXCLUDED.floor_id,
    x = EXCLUDED.x,
    y = EXCLUDED.y,
    node_type = EXCLUDED.node_type,
    label = EXCLUDED.label,
    room_id = EXCLUDED.room_id,
    connector_group_id = EXCLUDED.connector_group_id,
    is_public_start = EXCLUDED.is_public_start,
    is_active = EXCLUDED.is_active;

  DELETE FROM public.indoor_nav_nodes
  WHERE map_version_id = p_version_id
    AND id NOT IN (SELECT n->>'id' FROM jsonb_array_elements(coalesce(p_nodes, '[]'::jsonb)) AS n);

  -- Replace objects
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

  -- Insert edges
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
    status = CASE WHEN p_mark_saved THEN 'saved' ELSE 'draft' END,
    saved_at = CASE WHEN p_mark_saved THEN now() ELSE saved_at END,
    updated_at = now()
  WHERE id = p_version_id;
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range OR not_null_violation THEN
    PERFORM public.app_fail('VALIDATION');
END $$;

-- 5. UPDATE app_admin_create_indoor_draft TO PRESERVE ALL 005/007 OBJECT COLUMNS
CREATE OR REPLACE FUNCTION public.app_admin_create_indoor_draft(
  p_branch_id TEXT,
  p_title TEXT DEFAULT '',
  p_notes TEXT DEFAULT '',
  p_clone_from_version_id TEXT DEFAULT NULL
) RETURNS public.indoor_map_versions LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_next_num INT;
  v_src_id TEXT := p_clone_from_version_id;
  v_new public.indoor_map_versions;
BEGIN
  PERFORM public.app_require_admin();
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch_id) THEN
    PERFORM public.app_fail('NOT_FOUND');
  END IF;

  SELECT coalesce(max(version_number), 0) + 1 INTO v_next_num
  FROM public.indoor_map_versions WHERE branch_id = p_branch_id;

  IF v_src_id IS NULL THEN
    SELECT id INTO v_src_id FROM public.indoor_map_versions
    WHERE branch_id = p_branch_id AND status = 'published'
    ORDER BY version_number DESC LIMIT 1;
  END IF;

  INSERT INTO public.indoor_map_versions(id, branch_id, version_number, status, title, notes, created_by)
  VALUES (
    'imv-' || gen_random_uuid()::text,
    p_branch_id,
    v_next_num,
    'draft',
    coalesce(nullif(trim(p_title), ''), 'Bản nháp v' || v_next_num::text),
    coalesce(p_notes, ''),
    auth.uid()::text
  ) RETURNING * INTO v_new;

  IF v_src_id IS NOT NULL THEN
    CREATE TEMP TABLE _node_id_map (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL) ON COMMIT DROP;
    INSERT INTO _node_id_map(old_id, new_id)
    SELECT id, 'n-' || gen_random_uuid()::text FROM public.indoor_nav_nodes WHERE map_version_id = v_src_id;

    INSERT INTO public.indoor_nav_nodes(
      id, map_version_id, branch_id, building_id, floor_id,
      x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active
    )
    SELECT
      m.new_id, v_new.id, n.branch_id, n.building_id, n.floor_id,
      n.x, n.y, n.node_type, n.label, n.room_id, n.connector_group_id, n.is_public_start, n.is_active
    FROM public.indoor_nav_nodes n
    JOIN _node_id_map m ON m.old_id = n.id
    WHERE n.map_version_id = v_src_id;

    INSERT INTO public.indoor_map_objects(
      id, map_version_id, branch_id, building_id, floor_id, object_type,
      x, y, width, height, rotation_deg, elevation_meters, metadata,
      code, name, department, specialty_id, doctor_ids, service_tags, description,
      is_walkable, is_restricted, is_active, is_visible, is_locked, color, icon, linked_floor_id, verification_status,
      entry_node_id, sort_order
    )
    SELECT
      'obj-' || gen_random_uuid()::text, v_new.id, o.branch_id, o.building_id, o.floor_id, o.object_type,
      o.x, o.y, o.width, o.height,
      coalesce(o.rotation_deg, 0), o.elevation_meters, coalesce(o.metadata, '{}'::jsonb),
      o.code, o.name, o.department, o.specialty_id, o.doctor_ids, o.service_tags, o.description,
      o.is_walkable, o.is_restricted, o.is_active, o.is_visible,
      coalesce(o.is_locked, false), coalesce(o.color, ''), coalesce(o.icon, ''),
      o.linked_floor_id, coalesce(o.verification_status, 'draft'),
      m.new_id, o.sort_order
    FROM public.indoor_map_objects o
    LEFT JOIN _node_id_map m ON m.old_id = o.entry_node_id
    WHERE o.map_version_id = v_src_id;

    INSERT INTO public.indoor_nav_edges(
      id, map_version_id, branch_id, from_node_id, to_node_id,
      distance_meters, edge_type, is_bidirectional, is_open, closed_reason,
      wheelchair_accessible, is_restricted, restriction_note
    )
    SELECT
      'e-' || gen_random_uuid()::text, v_new.id, e.branch_id, mf.new_id, mt.new_id,
      e.distance_meters, e.edge_type, e.is_bidirectional, e.is_open, e.closed_reason,
      e.wheelchair_accessible, e.is_restricted, e.restriction_note
    FROM public.indoor_nav_edges e
    JOIN _node_id_map mf ON mf.old_id = e.from_node_id
    JOIN _node_id_map mt ON mt.old_id = e.to_node_id
    WHERE e.map_version_id = v_src_id;
  END IF;

  RETURN v_new;
END $$;

-- 6. RESTORE STRICT SERVER-SIDE VALIDATION IN app_admin_publish_indoor_map
-- If validation fails, transaction rolls back and old published version stays untouched.
DROP FUNCTION IF EXISTS public.app_admin_publish_indoor_map(TEXT,TIMESTAMPTZ);
CREATE OR REPLACE FUNCTION public.app_admin_publish_indoor_map(
  p_version_id TEXT,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS public.indoor_map_versions LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
  v_active_buildings INT;
  v_active_floors INT;
  v_active_entrances INT;
  v_active_edges INT;
  v_invalid_nodes INT;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status NOT IN ('draft', 'saved') THEN PERFORM public.app_fail('INDOOR_VERSION_LOCKED'); END IF;
  IF p_expected_updated_at IS NOT NULL AND v.updated_at <> p_expected_updated_at THEN
    PERFORM public.app_fail('CONFLICT');
  END IF;

  -- Lock branch row to prevent concurrent publish races
  PERFORM 1 FROM public.branches WHERE id = v.branch_id FOR UPDATE;

  SELECT count(*) INTO v_active_buildings
  FROM public.indoor_buildings
  WHERE branch_id = v.branch_id AND is_active = TRUE AND coalesce(status, 'active') = 'active';
  IF v_active_buildings < 1 THEN PERFORM public.app_fail('VALIDATION'); END IF;

  SELECT count(*) INTO v_active_floors
  FROM public.indoor_floors
  WHERE branch_id = v.branch_id AND is_active = TRUE AND coalesce(status, 'active') = 'active';
  IF v_active_floors < 1 THEN PERFORM public.app_fail('VALIDATION'); END IF;

  SELECT count(*) INTO v_active_entrances
  FROM public.indoor_nav_nodes
  WHERE map_version_id = p_version_id AND is_active = TRUE AND node_type IN ('entrance', 'gate');
  IF v_active_entrances < 1 THEN PERFORM public.app_fail('VALIDATION'); END IF;

  SELECT count(*) INTO v_active_edges
  FROM public.indoor_nav_edges
  WHERE map_version_id = p_version_id AND distance_meters > 0;
  IF v_active_edges < 1 THEN PERFORM public.app_fail('VALIDATION'); END IF;

  -- Reject nodes referencing deleted/inactive floors
  SELECT count(*) INTO v_invalid_nodes
  FROM public.indoor_nav_nodes n
  JOIN public.indoor_floors fl ON fl.id = n.floor_id
  WHERE n.map_version_id = p_version_id AND n.is_active = TRUE AND (fl.is_active = FALSE OR coalesce(fl.status, 'active') <> 'active');
  IF v_invalid_nodes > 0 THEN PERFORM public.app_fail('VALIDATION'); END IF;

  UPDATE public.indoor_map_versions
  SET status = 'archived', updated_at = now()
  WHERE branch_id = v.branch_id AND status = 'published' AND id <> p_version_id;

  UPDATE public.indoor_map_versions
  SET status = 'published', published_at = now(), published_by = auth.uid()::text, updated_at = now()
  WHERE id = p_version_id
  RETURNING * INTO v;

  RETURN v;
END $$;

-- 7. FLOOR CODE UNIQUENESS: Catch unique_violation cleanly as NAME_TAKEN (never SLOT_TAKEN)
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
EXCEPTION
  WHEN unique_violation THEN
    PERFORM public.app_fail('NAME_TAKEN');
END $$;

-- 8. MULTI-TABLE DELETE DEPENDENCY CHECKS: Count ALL FK children (including soft-deleted/inactive,
-- incoming to_node_id edges, indoor_qr_locations, doctor_location_assignments) so canHardDelete
-- never triggers FK 23503 crash.
CREATE OR REPLACE FUNCTION public.app_admin_check_branch_dependencies(p_branch_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_buildings INT := 0;
  v_all_buildings INT := 0;
  v_floors INT := 0;
  v_all_floors INT := 0;
  v_rooms INT := 0;
  v_all_objects INT := 0;
  v_doctors INT := 0;
  v_appointments INT := 0;
  v_future_appts INT := 0;
  v_prescriptions INT := 0;
  v_qrs INT := 0;
  v_all_qrs INT := 0;
  v_published_maps INT := 0;
  v_all_maps INT := 0;
  v_assignments INT := 0;
BEGIN
  PERFORM public.app_require_admin();
  SELECT count(*) INTO v_buildings FROM public.indoor_buildings WHERE branch_id = p_branch_id AND status <> 'deleted';
  SELECT count(*) INTO v_all_buildings FROM public.indoor_buildings WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_floors FROM public.indoor_floors WHERE branch_id = p_branch_id AND status <> 'deleted';
  SELECT count(*) INTO v_all_floors FROM public.indoor_floors WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_rooms FROM public.indoor_map_objects WHERE branch_id = p_branch_id AND object_type IN ('room', 'doctor_office') AND is_active = TRUE;
  SELECT count(*) INTO v_all_objects FROM public.indoor_map_objects WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_doctors FROM public.doctors WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_appointments FROM public.appointments WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_future_appts
  FROM public.appointments a
  JOIN public.time_slots s ON s.id = a.slot_id
  WHERE a.branch_id = p_branch_id AND a.status IN ('pending', 'confirmed') AND s.slot_date >= CURRENT_DATE;
  SELECT count(*) INTO v_prescriptions
  FROM public.prescriptions p
  JOIN public.appointments a ON a.id = p.appointment_id
  WHERE a.branch_id = p_branch_id;
  SELECT count(*) INTO v_qrs FROM public.location_qr_codes WHERE branch_id = p_branch_id AND status = 'active';
  SELECT count(*) INTO v_all_qrs FROM public.location_qr_codes WHERE branch_id = p_branch_id;
  SELECT v_all_qrs + count(*) INTO v_all_qrs FROM public.indoor_qr_locations WHERE branch_id = p_branch_id;
  SELECT count(*) INTO v_published_maps FROM public.indoor_map_versions WHERE branch_id = p_branch_id AND status = 'published';
  SELECT count(*) INTO v_all_maps FROM public.indoor_map_versions WHERE branch_id = p_branch_id;
  IF to_regclass('public.doctor_location_assignments') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.doctor_location_assignments WHERE branch_id = $1' INTO v_assignments USING p_branch_id;
  END IF;

  RETURN jsonb_build_object(
    'buildings', v_buildings,
    'floors', v_floors,
    'rooms', v_rooms,
    'doctors', v_doctors,
    'appointments', v_appointments,
    'futureAppointments', v_future_appts,
    'prescriptions', v_prescriptions,
    'qrs', v_qrs,
    'publishedMaps', v_published_maps,
    'canHardDelete', (
      v_all_buildings = 0 AND v_all_floors = 0 AND v_all_objects = 0
      AND v_doctors = 0 AND v_appointments = 0 AND v_prescriptions = 0
      AND v_all_qrs = 0 AND v_all_maps = 0 AND v_assignments = 0
    ),
    'canSoftDelete', TRUE
  );
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_check_building_dependencies(p_building_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_floors INT := 0;
  v_all_floors INT := 0;
  v_rooms INT := 0;
  v_all_objects INT := 0;
  v_nodes INT := 0;
  v_edges INT := 0;
  v_qrs INT := 0;
  v_all_qrs INT := 0;
  v_doctors INT := 0;
  v_all_assignments INT := 0;
  v_appointments INT := 0;
BEGIN
  PERFORM public.app_require_admin();
  SELECT count(*) INTO v_floors FROM public.indoor_floors WHERE building_id = p_building_id AND status <> 'deleted';
  SELECT count(*) INTO v_all_floors FROM public.indoor_floors WHERE building_id = p_building_id;
  SELECT count(*) INTO v_rooms FROM public.indoor_map_objects WHERE building_id = p_building_id AND object_type IN ('room', 'doctor_office');
  SELECT count(*) INTO v_all_objects FROM public.indoor_map_objects WHERE building_id = p_building_id;
  SELECT count(*) INTO v_nodes FROM public.indoor_nav_nodes WHERE building_id = p_building_id;
  SELECT count(*) INTO v_edges FROM public.indoor_nav_edges e
  WHERE EXISTS (SELECT 1 FROM public.indoor_nav_nodes n WHERE (n.id = e.from_node_id OR n.id = e.to_node_id) AND n.building_id = p_building_id);
  SELECT count(*) INTO v_qrs FROM public.location_qr_codes WHERE building_id = p_building_id AND status = 'active';
  SELECT count(*) INTO v_all_qrs FROM public.location_qr_codes WHERE building_id = p_building_id;
  SELECT v_all_qrs + count(*) INTO v_all_qrs FROM public.indoor_qr_locations WHERE building_id = p_building_id;
  IF to_regclass('public.doctor_location_assignments') IS NOT NULL THEN
    EXECUTE 'SELECT count(DISTINCT doctor_id) FROM public.doctor_location_assignments WHERE building_id = $1 AND is_active = TRUE' INTO v_doctors USING p_building_id;
    EXECUTE 'SELECT count(*) FROM public.doctor_location_assignments WHERE building_id = $1' INTO v_all_assignments USING p_building_id;
  END IF;
  SELECT count(*) INTO v_appointments FROM public.appointments a
  WHERE EXISTS (
    SELECT 1 FROM public.indoor_map_objects o
    WHERE o.building_id = p_building_id AND a.doctor_id::text = ANY(o.doctor_ids::text[])
  );

  RETURN jsonb_build_object(
    'floors', v_floors,
    'rooms', v_rooms,
    'nodes', v_nodes,
    'edges', v_edges,
    'qrs', v_qrs,
    'doctors', v_doctors,
    'appointments', v_appointments,
    'canHardDelete', (
      v_all_floors = 0 AND v_all_objects = 0 AND v_nodes = 0 AND v_edges = 0
      AND v_all_qrs = 0 AND v_all_assignments = 0 AND v_appointments = 0
    )
  );
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_check_floor_dependencies(p_floor_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_rooms INT := 0;
  v_objects INT := 0;
  v_nodes INT := 0;
  v_edges INT := 0;
  v_qrs INT := 0;
  v_all_qrs INT := 0;
  v_doctors INT := 0;
  v_all_assignments INT := 0;
  v_appointments INT := 0;
BEGIN
  PERFORM public.app_require_admin();
  SELECT count(*) INTO v_objects FROM public.indoor_map_objects WHERE floor_id = p_floor_id;
  SELECT count(*) INTO v_rooms FROM public.indoor_map_objects WHERE floor_id = p_floor_id AND object_type IN ('room', 'doctor_office');
  SELECT count(*) INTO v_nodes FROM public.indoor_nav_nodes WHERE floor_id = p_floor_id;
  SELECT count(*) INTO v_edges FROM public.indoor_nav_edges e
  WHERE EXISTS (SELECT 1 FROM public.indoor_nav_nodes n WHERE (n.id = e.from_node_id OR n.id = e.to_node_id) AND n.floor_id = p_floor_id);
  SELECT count(*) INTO v_qrs FROM public.location_qr_codes WHERE floor_id = p_floor_id AND status = 'active';
  SELECT count(*) INTO v_all_qrs FROM public.location_qr_codes WHERE floor_id = p_floor_id;
  SELECT v_all_qrs + count(*) INTO v_all_qrs FROM public.indoor_qr_locations WHERE floor_id = p_floor_id;
  IF to_regclass('public.doctor_location_assignments') IS NOT NULL THEN
    EXECUTE 'SELECT count(DISTINCT doctor_id) FROM public.doctor_location_assignments WHERE floor_id = $1 AND is_active = TRUE' INTO v_doctors USING p_floor_id;
    EXECUTE 'SELECT count(*) FROM public.doctor_location_assignments WHERE floor_id = $1' INTO v_all_assignments USING p_floor_id;
  END IF;
  SELECT count(*) INTO v_appointments FROM public.appointments a
  WHERE EXISTS (
    SELECT 1 FROM public.indoor_map_objects o
    WHERE o.floor_id = p_floor_id AND a.doctor_id::text = ANY(o.doctor_ids::text[])
  );

  RETURN jsonb_build_object(
    'rooms', v_rooms,
    'objects', v_objects,
    'nodes', v_nodes,
    'edges', v_edges,
    'qrs', v_qrs,
    'doctors', v_doctors,
    'appointments', v_appointments,
    'canHardDelete', (
      v_objects = 0 AND v_nodes = 0 AND v_edges = 0
      AND v_all_qrs = 0 AND v_all_assignments = 0 AND v_appointments = 0
    )
  );
END $$;

-- 9. FIX app_admin_set_branch_status: free time_slots on cancel, support notify, return affected count
DROP FUNCTION IF EXISTS public.app_admin_set_branch_status(TEXT,TEXT,TEXT,TEXT,TEXT);
CREATE OR REPLACE FUNCTION public.app_admin_set_branch_status(
  p_branch_id TEXT,
  p_status TEXT,
  p_reason TEXT DEFAULT '',
  p_appointment_action TEXT DEFAULT 'keep',
  p_target_branch_id TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  b public.branches;
  v_affected INT := 0;
BEGIN
  PERFORM public.app_require_admin();
  IF p_status NOT IN ('draft', 'active', 'inactive', 'archived', 'deleted') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  IF p_appointment_action NOT IN ('keep', 'transfer', 'notify', 'cancel') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  UPDATE public.branches SET
    status = p_status,
    is_active = (p_status = 'active'),
    archived_at = CASE WHEN p_status = 'archived' THEN coalesce(archived_at, now()) WHEN p_status = 'active' THEN NULL ELSE archived_at END,
    deleted_at = CASE WHEN p_status = 'deleted' THEN coalesce(deleted_at, now()) WHEN p_status <> 'deleted' THEN NULL ELSE deleted_at END,
    updated_at = now()
  WHERE id = p_branch_id
  RETURNING * INTO b;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  IF p_status IN ('inactive', 'archived', 'deleted') THEN
    IF p_appointment_action = 'transfer' AND p_target_branch_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_target_branch_id AND status = 'active' AND id <> p_branch_id) THEN
        PERFORM public.app_fail('VALIDATION');
      END IF;
      UPDATE public.appointments a SET branch_id = p_target_branch_id, updated_at = now()
      FROM public.time_slots s
      WHERE a.slot_id = s.id AND a.branch_id = p_branch_id
        AND a.status IN ('pending', 'confirmed') AND s.slot_date >= CURRENT_DATE;
      GET DIAGNOSTICS v_affected = ROW_COUNT;
    ELSIF p_appointment_action = 'cancel' THEN
      WITH cancelled AS (
        UPDATE public.appointments a SET status = 'cancelled', updated_at = now()
        FROM public.time_slots s
        WHERE a.slot_id = s.id AND a.branch_id = p_branch_id
          AND a.status IN ('pending', 'confirmed') AND s.slot_date >= CURRENT_DATE
        RETURNING a.slot_id
      )
      UPDATE public.time_slots SET is_booked = FALSE
      WHERE id IN (SELECT slot_id FROM cancelled);
      GET DIAGNOSTICS v_affected = ROW_COUNT;
    ELSIF p_appointment_action = 'notify' THEN
      SELECT count(*) INTO v_affected
      FROM public.appointments a
      JOIN public.time_slots s ON s.id = a.slot_id
      WHERE a.branch_id = p_branch_id AND a.status IN ('pending', 'confirmed') AND s.slot_date >= CURRENT_DATE;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'branch', to_jsonb(b),
    'affectedAppointments', v_affected
  );
END $$;

-- 10. HARDEN QR LIFECYCLE RPCs
-- 10a. Replace QR: never copy an already-expired expires_at; reset to NULL if old expiry is in the past.
CREATE OR REPLACE FUNCTION public.app_admin_replace_location_qr(
  p_qr_id TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_q public.location_qr_codes;
  new_q public.location_qr_codes;
  v_reason TEXT := coalesce(nullif(trim(p_reason), ''), 'Admin thay thế mã QR');
  v_expires TIMESTAMPTZ;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_q FROM public.location_qr_codes WHERE id = p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  v_expires := CASE WHEN old_q.expires_at IS NOT NULL AND old_q.expires_at > now() THEN old_q.expires_at ELSE NULL END;

  INSERT INTO public.location_qr_codes(
    id, token, qr_type, version, branch_id, building_id, floor_id,
    room_object_id, room_code, node_id, map_version_id, doctor_id,
    label, location_hint, status, expires_at, created_by, created_by_role
  ) VALUES (
    'lqr-' || gen_random_uuid()::text,
    'CCQR:v1:' || replace(gen_random_uuid()::text, '-', ''),
    old_q.qr_type,
    old_q.version + 1,
    old_q.branch_id, old_q.building_id, old_q.floor_id,
    old_q.room_object_id, old_q.room_code, old_q.node_id, old_q.map_version_id, old_q.doctor_id,
    old_q.label, old_q.location_hint, 'active', v_expires, auth.uid()::text, 'admin'
  ) RETURNING * INTO new_q;

  UPDATE public.location_qr_codes SET
    status = 'replaced',
    replaced_by_id = new_q.id,
    revoked_at = now(),
    revoked_by = auth.uid()::text,
    revoke_reason = v_reason,
    updated_at = now()
  WHERE id = p_qr_id;

  INSERT INTO public.location_qr_history(id, qr_id, branch_id, action, actor_id, actor_role, actor_name, reason)
  VALUES
    ('lqh-' || gen_random_uuid()::text, p_qr_id, old_q.branch_id, 'replaced', auth.uid()::text, 'admin', 'Admin', v_reason),
    ('lqh-' || gen_random_uuid()::text, new_q.id, new_q.branch_id, 'created', auth.uid()::text, 'admin', 'Admin', 'Thay thế cho ' || p_qr_id);

  RETURN new_q;
END $$;

-- 10b. Deactivate legacy indoor_qr_locations
CREATE OR REPLACE FUNCTION public.app_admin_deactivate_indoor_qr(p_qr_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.app_require_admin();
  UPDATE public.indoor_qr_locations SET is_active = FALSE WHERE id = p_qr_id;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
END $$;
