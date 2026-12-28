-- =====================================================================
-- Migration 010: RBAC Function Execute Grants Restoration, QR Lifecycle
-- Completion (Edit, Reactivate, Fixed Replace), Indoor Map Version
-- Lifecycle (Unpublish, Safe Delete, Rollback-enabled Publish, Single
-- Canonical Draft Overload), and Strict Active-Building Floor Guard.
--
-- Safe, idempotent PostgreSQL / Supabase migration.
-- Preserves all existing tables, RLS policies, MFA checks, and real data.
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. EXTEND location_qr_history ACTION CHECK FOR UPDATE & REACTIVATION
-- =====================================================================
DO $$
DECLARE
  con_name TEXT;
BEGIN
  IF to_regclass('public.location_qr_history') IS NOT NULL THEN
    SELECT c.conname INTO con_name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'location_qr_history'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%action%';
    IF con_name IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.location_qr_history DROP CONSTRAINT %I', con_name);
    END IF;
    ALTER TABLE public.location_qr_history
      ADD CONSTRAINT location_qr_history_action_check
      CHECK (action IN ('created', 'updated', 'revoked', 'replaced', 'reactivated', 'auto_revoked_room_changed'));
  END IF;
END $$;

-- =====================================================================
-- 2. FIX app_admin_replace_location_qr (UUID types + BIGINT identity history
--    + uniqueness enforcement for same room/node target)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_replace_location_qr(
  p_qr_id TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_q public.location_qr_codes;
  new_q public.location_qr_codes;
  v_reason TEXT := coalesce(nullif(trim(p_reason), ''), 'Admin thay thế mã QR');
  v_token TEXT := 'CCQR:v1:' || replace(gen_random_uuid()::text, '-', '') || substr(md5(clock_timestamp()::text), 1, 8);
  v_expires TIMESTAMPTZ;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_q FROM public.location_qr_codes WHERE id = p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  v_expires := CASE WHEN old_q.expires_at IS NOT NULL AND old_q.expires_at > now() THEN old_q.expires_at ELSE NULL END;

  INSERT INTO public.location_qr_codes(
    token, qr_type, version, branch_id, building_id, floor_id,
    room_object_id, room_code, node_id, map_version_id, doctor_id,
    label, location_hint, status, expires_at, created_by, created_by_role
  ) VALUES (
    v_token,
    old_q.qr_type,
    old_q.version + 1,
    old_q.branch_id, old_q.building_id, old_q.floor_id,
    old_q.room_object_id, old_q.room_code, old_q.node_id, old_q.map_version_id, old_q.doctor_id,
    old_q.label, old_q.location_hint, 'active', v_expires, auth.uid(), 'admin'
  ) RETURNING * INTO new_q;

  -- Mark the replaced QR inactive with successor link
  UPDATE public.location_qr_codes SET
    status = 'replaced',
    replaced_by_id = new_q.id,
    revoked_at = now(),
    revoked_by = auth.uid(),
    revoke_reason = v_reason,
    updated_at = now()
  WHERE id = old_q.id;

  -- Enforce uniqueness: deactivate any other stray active QR pointing to the exact same room/node/doctor
  UPDATE public.location_qr_codes SET
    status = 'replaced',
    replaced_by_id = new_q.id,
    revoked_at = now(),
    revoked_by = auth.uid(),
    revoke_reason = v_reason,
    updated_at = now()
  WHERE id <> new_q.id
    AND id <> old_q.id
    AND branch_id = old_q.branch_id
    AND qr_type = old_q.qr_type
    AND status = 'active'
    AND (
      (old_q.room_object_id IS NOT NULL AND room_object_id = old_q.room_object_id)
      OR (old_q.node_id IS NOT NULL AND node_id = old_q.node_id)
      OR (old_q.doctor_id IS NOT NULL AND doctor_id = old_q.doctor_id)
    );

  PERFORM public.app_log_qr_history(old_q.id, old_q.branch_id, 'replaced', 'admin', v_reason);
  PERFORM public.app_log_qr_history(new_q.id, new_q.branch_id, 'created', 'admin', 'Thay thế cho ' || old_q.id);
  PERFORM public.app_audit('admin', 'replace_location_qr', 'location_qr_code', new_q.id, to_jsonb(old_q), to_jsonb(new_q), v_reason);
  RETURN new_q;
END $$;

-- =====================================================================
-- 3. ADD app_admin_update_location_qr (Edit QR metadata safely)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_update_location_qr(
  p_qr_id TEXT,
  p_patch JSONB
) RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_q public.location_qr_codes;
  new_q public.location_qr_codes;
  v_label TEXT;
  v_hint TEXT;
  v_expires TIMESTAMPTZ;
  v_has_expires BOOLEAN := (p_patch ? 'expires_at');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_q FROM public.location_qr_codes WHERE id = p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;

  v_label := coalesce(nullif(trim(p_patch->>'label'), ''), old_q.label);
  v_hint := CASE WHEN p_patch ? 'location_hint' THEN coalesce(trim(p_patch->>'location_hint'), '') ELSE old_q.location_hint END;
  v_expires := CASE
    WHEN NOT v_has_expires THEN old_q.expires_at
    WHEN nullif(trim(p_patch->>'expires_at'), '') IS NULL THEN NULL
    ELSE (p_patch->>'expires_at')::timestamptz
  END;

  IF length(trim(v_label)) < 1 THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  UPDATE public.location_qr_codes SET
    label = v_label,
    location_hint = v_hint,
    expires_at = v_expires,
    updated_at = now()
  WHERE id = p_qr_id
  RETURNING * INTO new_q;

  PERFORM public.app_log_qr_history(new_q.id, new_q.branch_id, 'updated', 'admin', 'Admin cập nhật thông tin QR: ' || new_q.label);
  PERFORM public.app_audit('admin', 'update_location_qr', 'location_qr_code', new_q.id, to_jsonb(old_q), to_jsonb(new_q), new_q.label);
  RETURN new_q;
EXCEPTION
  WHEN data_exception OR check_violation THEN
    PERFORM public.app_fail('VALIDATION');
END $$;

-- =====================================================================
-- 4. ADD app_admin_reactivate_location_qr (Reactivate revoked QR safely)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_reactivate_location_qr(
  p_qr_id TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS public.location_qr_codes LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_q public.location_qr_codes;
  new_q public.location_qr_codes;
  v_reason TEXT := coalesce(nullif(trim(p_reason), ''), 'Admin kích hoạt lại mã QR');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_q FROM public.location_qr_codes WHERE id = p_qr_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF old_q.status <> 'revoked' THEN PERFORM public.app_fail('ACTION_NOT_ALLOWED'); END IF;

  -- Prevent duplicate active QRs for the same unique target
  IF EXISTS (
    SELECT 1 FROM public.location_qr_codes
    WHERE id <> old_q.id
      AND branch_id = old_q.branch_id
      AND qr_type = old_q.qr_type
      AND status = 'active'
      AND (
        (old_q.room_object_id IS NOT NULL AND room_object_id = old_q.room_object_id)
        OR (old_q.node_id IS NOT NULL AND node_id = old_q.node_id)
        OR (old_q.doctor_id IS NOT NULL AND doctor_id = old_q.doctor_id)
      )
  ) THEN
    PERFORM public.app_fail('CONFLICT');
  END IF;

  UPDATE public.location_qr_codes SET
    status = 'active',
    revoked_at = NULL,
    revoked_by = NULL,
    revoke_reason = '',
    expires_at = CASE WHEN expires_at IS NOT NULL AND expires_at <= now() THEN NULL ELSE expires_at END,
    updated_at = now()
  WHERE id = p_qr_id
  RETURNING * INTO new_q;

  PERFORM public.app_log_qr_history(new_q.id, new_q.branch_id, 'reactivated', 'admin', v_reason);
  PERFORM public.app_audit('admin', 'reactivate_location_qr', 'location_qr_code', new_q.id, to_jsonb(old_q), to_jsonb(new_q), v_reason);
  RETURN new_q;
END $$;

-- =====================================================================
-- 5. FIX app_admin_create_indoor_draft AMBIGUOUS OVERLOAD (PGRST203)
--    Drop the conflicting 4-arg overload from Migration 008 and keep ONE
--    canonical 5-arg signature returning TEXT (version id), preserving
--    all 005/007 object columns.
-- =====================================================================
DROP FUNCTION IF EXISTS public.app_admin_create_indoor_draft(TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.app_admin_create_indoor_draft(
  p_branch_id TEXT,
  p_title TEXT DEFAULT '',
  p_notes TEXT DEFAULT '',
  p_source_id TEXT DEFAULT NULL,
  p_empty BOOLEAN DEFAULT FALSE
) RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_next_num INT;
  v_src_id TEXT := nullif(trim(coalesce(p_source_id, '')), '');
  v_new_id TEXT := 'imv-' || gen_random_uuid()::text;
BEGIN
  PERFORM public.app_require_admin();
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch_id) THEN
    PERFORM public.app_fail('NOT_FOUND');
  END IF;

  SELECT coalesce(max(version_number), 0) + 1 INTO v_next_num
  FROM public.indoor_map_versions WHERE branch_id = p_branch_id;

  IF NOT coalesce(p_empty, FALSE) AND v_src_id IS NULL THEN
    SELECT id INTO v_src_id FROM public.indoor_map_versions
    WHERE branch_id = p_branch_id AND status = 'published'
    ORDER BY version_number DESC LIMIT 1;
  END IF;

  INSERT INTO public.indoor_map_versions(id, branch_id, version_number, status, title, notes, created_by)
  VALUES (
    v_new_id,
    p_branch_id,
    v_next_num,
    'draft',
    coalesce(nullif(trim(p_title), ''), 'Bản nháp v' || v_next_num::text),
    coalesce(p_notes, ''),
    auth.uid()::text
  );

  IF NOT coalesce(p_empty, FALSE) AND v_src_id IS NOT NULL THEN
    CREATE TEMP TABLE _node_id_map (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL) ON COMMIT DROP;
    INSERT INTO _node_id_map(old_id, new_id)
    SELECT id, 'n-' || gen_random_uuid()::text FROM public.indoor_nav_nodes WHERE map_version_id = v_src_id;

    INSERT INTO public.indoor_nav_nodes(
      id, map_version_id, branch_id, building_id, floor_id,
      x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active
    )
    SELECT
      m.new_id, v_new_id, n.branch_id, n.building_id, n.floor_id,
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
      'obj-' || gen_random_uuid()::text, v_new_id, o.branch_id, o.building_id, o.floor_id, o.object_type,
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
      'e-' || gen_random_uuid()::text, v_new_id, e.branch_id, mf.new_id, mt.new_id,
      e.distance_meters, e.edge_type, e.is_bidirectional, e.is_open, e.closed_reason,
      e.wheelchair_accessible, e.is_restricted, e.restriction_note
    FROM public.indoor_nav_edges e
    JOIN _node_id_map mf ON mf.old_id = e.from_node_id
    JOIN _node_id_map mt ON mt.old_id = e.to_node_id
    WHERE e.map_version_id = v_src_id;
  END IF;

  INSERT INTO public.indoor_map_change_history(id, branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    'ich-' || gen_random_uuid()::text,
    p_branch_id,
    v_new_id,
    'create_draft',
    auth.uid()::text,
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    'Tạo bản nháp v' || v_next_num::text
  );

  RETURN v_new_id;
END $$;

-- =====================================================================
-- 6. FIX app_admin_publish_indoor_map TO SUPPORT ARCHIVED ROLLBACK TOO
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_publish_indoor_map(
  p_version_id TEXT,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS public.indoor_map_versions LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
  v_was_archived BOOLEAN;
  v_active_buildings INT;
  v_active_floors INT;
  v_active_entrances INT;
  v_active_edges INT;
  v_invalid_nodes INT;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status NOT IN ('draft', 'saved', 'archived') THEN PERFORM public.app_fail('INDOOR_VERSION_LOCKED'); END IF;
  v_was_archived := (v.status = 'archived');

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

  SELECT count(*) INTO v_invalid_nodes
  FROM public.indoor_nav_nodes n
  JOIN public.indoor_floors fl ON fl.id = n.floor_id
  WHERE n.map_version_id = p_version_id AND n.is_active = TRUE AND (fl.is_active = FALSE OR coalesce(fl.status, 'active') <> 'active');
  IF v_invalid_nodes > 0 THEN PERFORM public.app_fail('VALIDATION'); END IF;

  UPDATE public.indoor_map_versions
  SET status = 'archived', archived_at = now(), updated_at = now()
  WHERE branch_id = v.branch_id AND status = 'published' AND id <> p_version_id;

  UPDATE public.indoor_map_versions
  SET status = 'published', archived_at = NULL, published_at = now(), published_by = auth.uid()::text, updated_at = now()
  WHERE id = p_version_id
  RETURNING * INTO v;

  INSERT INTO public.indoor_map_change_history(id, branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    'ich-' || gen_random_uuid()::text,
    v.branch_id,
    v.id,
    CASE WHEN v_was_archived THEN 'rollback_map' ELSE 'publish_map' END,
    auth.uid()::text,
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    CASE WHEN v_was_archived THEN 'Khôi phục & xuất bản lại phiên bản v' || v.version_number::text ELSE 'Xuất bản bản đồ chính thức v' || v.version_number::text END
  );

  PERFORM public.app_audit(
    'admin',
    CASE WHEN v_was_archived THEN 'rollback_indoor_map' ELSE 'publish_indoor_map' END,
    'indoor_map_version',
    v.id,
    NULL,
    to_jsonb(v),
    v.title
  );

  RETURN v;
END $$;

-- =====================================================================
-- 7. ADD app_admin_unpublish_indoor_map (Revoke / suspend published map)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_unpublish_indoor_map(
  p_version_id TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS public.indoor_map_versions LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
  v_reason TEXT := coalesce(nullif(trim(p_reason), ''), 'Admin thu hồi / tạm ngừng phiên bản bản đồ');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status <> 'published' THEN PERFORM public.app_fail('ACTION_NOT_ALLOWED'); END IF;

  UPDATE public.indoor_map_versions
  SET status = 'archived', archived_at = now(), updated_at = now()
  WHERE id = p_version_id
  RETURNING * INTO v;

  INSERT INTO public.indoor_map_change_history(id, branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    'ich-' || gen_random_uuid()::text,
    v.branch_id,
    v.id,
    'rollback_map',
    auth.uid()::text,
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    'Thu hồi bản chính thức v' || v.version_number::text || ': ' || v_reason
  );

  PERFORM public.app_audit('admin', 'unpublish_indoor_map', 'indoor_map_version', v.id, NULL, to_jsonb(v), v_reason);
  RETURN v;
END $$;

-- =====================================================================
-- 8. ADD app_admin_delete_indoor_version (Delete draft or unreferenced
--    archived version safely without touching audit trail)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.app_admin_delete_indoor_version(
  p_version_id TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
  v_active_qrs INT := 0;
  v_reason TEXT := coalesce(nullif(trim(p_reason), ''), 'Admin xóa phiên bản bản đồ không còn sử dụng');
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status = 'published' THEN PERFORM public.app_fail('ACTION_NOT_ALLOWED'); END IF;

  IF to_regclass('public.location_qr_codes') IS NOT NULL THEN
    SELECT count(*) INTO v_active_qrs
    FROM public.location_qr_codes
    WHERE map_version_id = p_version_id AND status = 'active';
    IF v_active_qrs > 0 THEN
      PERFORM public.app_fail('IN_USE');
    END IF;
  END IF;

  -- Preserve change history rows by detaching version FK if present
  UPDATE public.indoor_map_change_history
  SET map_version_id = NULL
  WHERE map_version_id = p_version_id;

  DELETE FROM public.indoor_map_versions WHERE id = p_version_id;

  INSERT INTO public.indoor_map_change_history(id, branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    'ich-' || gen_random_uuid()::text,
    v.branch_id,
    NULL,
    'save_draft',
    auth.uid()::text,
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    'Xóa phiên bản v' || v.version_number::text || ' (' || v.title || '): ' || v_reason
  );

  PERFORM public.app_audit('admin', 'delete_indoor_map_version', 'indoor_map_version', p_version_id, to_jsonb(v), NULL, v_reason);
  RETURN jsonb_build_object('deleted', true, 'id', p_version_id);
END $$;

-- =====================================================================
-- 9. HARDEN app_admin_save_indoor_floor: Reject adding new floor to an
--    inactive / suspended / deleted building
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
  -- Creating a new floor requires an ACTIVE building; editing an existing floor allows non-deleted building
  IF fid IS NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.indoor_buildings
      WHERE id = v_building AND branch_id = v_branch AND is_active = TRUE AND coalesce(status, 'active') = 'active'
    ) THEN
      PERFORM public.app_fail('VALIDATION');
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.indoor_buildings
      WHERE id = v_building AND branch_id = v_branch AND coalesce(status, 'active') <> 'deleted'
    ) THEN
      PERFORM public.app_fail('VALIDATION');
    END IF;
  END IF;

  IF v_code = '' THEN
    v_code := CASE WHEN v_num < 0 THEN 'B' || abs(v_num)::text WHEN v_num = 0 THEN 'G' ELSE 'F' || v_num::text END;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.indoor_floors
    WHERE building_id = v_building AND upper(trim(code)) = v_code AND coalesce(status, 'active') <> 'deleted' AND (fid IS NULL OR id <> fid)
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

-- =====================================================================
-- 10. RESTORE ALL EXECUTE GRANTS FOR authenticated (FIXES 42501 FORBIDDEN)
--     Every RPC enforces its own role check (app_require_admin /
--     app_require_doctor / has_required_aal). PUBLIC and anon stay revoked.
-- =====================================================================
DO $$
DECLARE
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        -- Location & Doctor QR RPCs
        'app_admin_create_location_qr',
        'app_admin_update_location_qr',
        'app_admin_revoke_location_qr',
        'app_admin_replace_location_qr',
        'app_admin_reactivate_location_qr',
        'app_doctor_create_room_qr',
        'app_doctor_revoke_my_qr',
        'app_verify_location_qr',
        -- Indoor Building / Floor / Map Version RPCs
        'app_admin_save_indoor_building',
        'app_admin_check_building_dependencies',
        'app_admin_delete_building',
        'app_admin_save_indoor_floor',
        'app_admin_check_floor_dependencies',
        'app_admin_delete_floor',
        'app_admin_create_indoor_draft',
        'app_admin_save_indoor_draft',
        'app_admin_publish_indoor_map',
        'app_admin_unpublish_indoor_map',
        'app_admin_delete_indoor_version',
        'app_admin_set_indoor_edge',
        'app_admin_create_indoor_qr',
        'app_admin_deactivate_indoor_qr',
        'app_indoor_qr_is_old',
        -- Doctor Location Assignment RPCs
        'app_admin_save_doctor_assignment',
        'app_admin_delete_doctor_assignment',
        'app_doctor_change_my_room',
        -- Branch & GPS RPCs
        'app_admin_save_branch',
        'app_admin_check_branch_dependencies',
        'app_admin_set_branch_status',
        'app_admin_delete_branch',
        'app_admin_restore_branch_history',
        'app_admin_update_gps_settings'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
