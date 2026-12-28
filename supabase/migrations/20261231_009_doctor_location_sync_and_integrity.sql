-- =====================================================================
-- Migration 009: Bidirectional Doctor-Room Location Sync, Dependency
-- Check Fix (status='active' instead of non-existent is_active),
-- Doctor Self-Service Room Change RPC (branch-scoped RBAC), and
-- Realtime Publication for Doctors & Indoor Map Objects.
--
-- Safe, idempotent PostgreSQL / Supabase migration.
-- Preserves all existing tables, foreign keys, and production data.
-- Contains ZERO mock/fake data.
-- =====================================================================

BEGIN;

-- 1. FIX dependency checks from Migration 008:
-- `doctor_location_assignments` uses `status = 'active'` (NOT `is_active`).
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
    EXECUTE 'SELECT count(DISTINCT doctor_id) FROM public.doctor_location_assignments WHERE building_id = $1 AND status = ''active''' INTO v_doctors USING p_building_id;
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
    EXECUTE 'SELECT count(DISTINCT doctor_id) FROM public.doctor_location_assignments WHERE floor_id = $1 AND status = ''active''' INTO v_doctors USING p_floor_id;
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

-- 2. Internal helper: Synchronize `indoor_map_objects.doctor_ids` cleanly for one doctor
-- so the doctor appears ONLY in rooms where they hold an active assignment (zero ghost duplicates).
CREATE OR REPLACE FUNCTION public.app_sync_doctor_map_objects(p_doctor_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc_text TEXT := p_doctor_id::text;
BEGIN
  -- Remove doctor from any published-map object where they no longer have an active assignment
  UPDATE public.indoor_map_objects o
  SET doctor_ids = array_remove(o.doctor_ids, v_doc_text)
  WHERE v_doc_text = ANY(o.doctor_ids)
    AND NOT EXISTS (
      SELECT 1 FROM public.doctor_location_assignments a
      WHERE a.doctor_id = p_doctor_id
        AND a.status = 'active'
        AND a.room_object_id = o.id
    );

  -- Ensure doctor is present on every room object where they hold an active assignment
  UPDATE public.indoor_map_objects o
  SET doctor_ids = array_append(o.doctor_ids, v_doc_text)
  WHERE EXISTS (
      SELECT 1 FROM public.doctor_location_assignments a
      WHERE a.doctor_id = p_doctor_id
        AND a.status = 'active'
        AND a.room_object_id = o.id
    )
    AND NOT (v_doc_text = ANY(o.doctor_ids));
END $$;

-- 3. Upgrade app_admin_save_doctor_assignment:
-- - Accepts room + doctor_office on active published map
-- - When replacing primary room (`replace_primary = true`, default true when is_primary=true),
--   deactivates previous primary assignment so doctor NEVER ghosts in old room
-- - Bidirectionally syncs `indoor_map_objects.doctor_ids` and `public.doctors`
-- - Auto-revokes old active doctor QR codes when room/branch changes
-- - Inserts patient notifications for upcoming appointments when room changes (without mutating slots)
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
  v_replace_primary BOOLEAN := coalesce((p_input->>'replace_primary')::boolean, v_is_primary);
  v_status TEXT := coalesce(nullif(trim(p_input->>'status'), ''), 'active');
  v_pub_ver_id TEXT;
  v_room public.indoor_map_objects;
  v_prev_doc public.doctors;
  v_res public.doctor_location_assignments;
  v_doc_name TEXT;
  v_bld_name TEXT;
  v_fl_name TEXT;
BEGIN
  PERFORM public.app_require_admin();
  IF v_doctor_id IS NULL OR v_branch_id IS NULL OR v_building_id IS NULL OR v_floor_id IS NULL OR v_room_object_id IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;
  SELECT * INTO v_prev_doc FROM public.doctors WHERE id = v_doctor_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_fail('NOT_FOUND');
  END IF;

  -- Require active branch
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = v_branch_id AND is_active = TRUE AND coalesce(status, 'active') = 'active') THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  -- Require published indoor map for the branch
  SELECT id INTO v_pub_ver_id
    FROM public.indoor_map_versions
    WHERE branch_id = v_branch_id AND status = 'published'
    ORDER BY version_number DESC LIMIT 1;
  IF v_pub_ver_id IS NULL THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  -- Require active, visible, non-restricted, routable room/doctor_office on that published map
  SELECT * INTO v_room
    FROM public.indoor_map_objects
    WHERE id = v_room_object_id
      AND map_version_id = v_pub_ver_id
      AND branch_id = v_branch_id
      AND building_id = v_building_id
      AND floor_id = v_floor_id
      AND object_type IN ('room', 'doctor_office')
      AND is_active = TRUE
      AND is_visible = TRUE
      AND is_restricted = FALSE
      AND entry_node_id IS NOT NULL;
  IF NOT FOUND THEN
    PERFORM public.app_fail('VALIDATION');
  END IF;

  IF v_is_primary THEN
    UPDATE public.doctor_location_assignments
      SET is_primary = FALSE,
          status = CASE WHEN v_replace_primary AND status = 'active' THEN 'inactive' ELSE status END,
          updated_at = now()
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

  -- Sync primary location back onto public.doctors
  IF v_is_primary AND v_status = 'active' THEN
    UPDATE public.doctors SET
      branch_id = v_branch_id,
      building_id = v_building_id,
      floor_id = v_floor_id,
      room_object_id = v_room.id,
      room = v_room.code
    WHERE id = v_doctor_id;

    -- Auto-revoke outdated active doctor room QRs when room or branch changed
    IF (coalesce(v_prev_doc.room_object_id, '') <> v_room.id OR coalesce(v_prev_doc.branch_id, '') <> v_branch_id)
       AND to_regclass('public.location_qr_codes') IS NOT NULL THEN
      UPDATE public.location_qr_codes
      SET status = 'revoked', revoked_at = now(), updated_at = now()
      WHERE doctor_id = v_doctor_id AND status = 'active' AND coalesce(room_object_id, '') <> v_room.id;
    END IF;

    -- Notify patients with upcoming appointments if room changed on the same branch
    IF coalesce(v_prev_doc.room_object_id, '') <> '' AND coalesce(v_prev_doc.room_object_id, '') <> v_room.id
       AND to_regclass('public.notifications') IS NOT NULL THEN
      SELECT full_name INTO v_doc_name FROM public.profiles WHERE id = v_prev_doc.profile_id;
      SELECT name INTO v_bld_name FROM public.indoor_buildings WHERE id = v_building_id;
      SELECT name INTO v_fl_name FROM public.indoor_floors WHERE id = v_floor_id;

      INSERT INTO public.notifications(user_id, channel, category, title, body, deep_link, dedupe_key)
      SELECT DISTINCT
        a.patient_id,
        'in_app',
        'doctor_room_changed',
        'Cập nhật phòng khám của bác sĩ',
        format(
          'BS. %s đã chuyển sang phòng %s (%s · %s). Vui lòng xem chỉ đường mới trước khi đến khám.',
          coalesce(v_doc_name, ''),
          v_room.code,
          coalesce(v_fl_name, ''),
          coalesce(v_bld_name, '')
        ),
        '/client/indoor-nav?appointmentId=' || a.id::text,
        'doctor_room_changed:' || a.id::text || ':' || v_room.id || ':' || extract(epoch from now())::bigint::text
      FROM public.appointments a
      JOIN public.time_slots s ON s.id = a.slot_id
      WHERE a.doctor_id = v_doctor_id
        AND a.branch_id = v_branch_id
        AND a.status IN ('pending', 'confirmed')
        AND s.slot_date >= CURRENT_DATE
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  -- Bidirectional sync on indoor_map_objects.doctor_ids
  PERFORM public.app_sync_doctor_map_objects(v_doctor_id);

  PERFORM public.app_audit(
    'admin', 'update_doctor_location', 'doctor_location_assignment', v_res.id,
    NULL, to_jsonb(v_res), coalesce(trim(p_input->>'schedule_note'), 'Phân công phòng khám bác sĩ')
  );
  RETURN v_res;
END $$;

-- 4. Upgrade app_admin_delete_doctor_assignment to bidirectionally clean up indoor_map_objects & doctors
CREATE OR REPLACE FUNCTION public.app_admin_delete_doctor_assignment(p_id TEXT, p_reason TEXT DEFAULT '')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_a public.doctor_location_assignments;
  next_a public.doctor_location_assignments;
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO old_a FROM public.doctor_location_assignments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  DELETE FROM public.doctor_location_assignments WHERE id = p_id;

  IF old_a.is_primary THEN
    SELECT * INTO next_a
      FROM public.doctor_location_assignments
      WHERE doctor_id = old_a.doctor_id AND status = 'active'
      ORDER BY updated_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.doctor_location_assignments SET is_primary = TRUE, updated_at = now() WHERE id = next_a.id;
      UPDATE public.doctors SET
        branch_id = next_a.branch_id,
        building_id = next_a.building_id,
        floor_id = next_a.floor_id,
        room_object_id = next_a.room_object_id,
        room = next_a.room_code
      WHERE id = old_a.doctor_id;
    ELSE
      UPDATE public.doctors SET
        building_id = NULL,
        floor_id = NULL,
        room_object_id = NULL,
        room = ''
      WHERE id = old_a.doctor_id;
    END IF;
  END IF;

  PERFORM public.app_sync_doctor_map_objects(old_a.doctor_id);

  PERFORM public.app_audit('admin', 'delete_doctor_location', 'doctor_location_assignment', p_id, to_jsonb(old_a), NULL, coalesce(trim(p_reason), 'Xóa phân công phòng khám'));
  RETURN jsonb_build_object('deleted', true);
END $$;

-- 5. Doctor self-service room change RPC (strictly scoped to own doctor record & own assigned branch)
CREATE OR REPLACE FUNCTION public.app_doctor_change_my_room(
  p_building_id TEXT,
  p_floor_id TEXT,
  p_room_object_id TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS public.doctor_location_assignments LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc public.doctors;
  v_pub_ver_id TEXT;
  v_room public.indoor_map_objects;
  v_res public.doctor_location_assignments;
  v_doc_name TEXT;
  v_bld_name TEXT;
  v_fl_name TEXT;
BEGIN
  IF NOT public.has_required_aal() THEN PERFORM public.app_fail('FORBIDDEN'); END IF;
  SELECT * INTO v_doc FROM public.doctors WHERE profile_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('FORBIDDEN'); END IF;
  IF v_doc.branch_id IS NULL OR trim(v_doc.branch_id) = '' THEN PERFORM public.app_fail('VALIDATION'); END IF;

  SELECT id INTO v_pub_ver_id
    FROM public.indoor_map_versions
    WHERE branch_id = v_doc.branch_id AND status = 'published'
    ORDER BY version_number DESC LIMIT 1;
  IF v_pub_ver_id IS NULL THEN PERFORM public.app_fail('VALIDATION'); END IF;

  -- Strictly require room to belong to the doctor's OWN assigned branch
  SELECT * INTO v_room
    FROM public.indoor_map_objects
    WHERE id = p_room_object_id
      AND map_version_id = v_pub_ver_id
      AND branch_id = v_doc.branch_id
      AND building_id = p_building_id
      AND floor_id = p_floor_id
      AND object_type IN ('room', 'doctor_office')
      AND is_active = TRUE
      AND is_visible = TRUE
      AND is_restricted = FALSE
      AND entry_node_id IS NOT NULL;
  IF NOT FOUND THEN PERFORM public.app_fail('VALIDATION'); END IF;

  UPDATE public.doctor_location_assignments
    SET is_primary = FALSE, status = 'inactive', updated_at = now()
    WHERE doctor_id = v_doc.id AND is_primary = TRUE AND status = 'active';

  INSERT INTO public.doctor_location_assignments(
    doctor_id, branch_id, building_id, floor_id, room_object_id, room_code, room_name,
    schedule_note, is_primary, status, created_by
  ) VALUES (
    v_doc.id, v_doc.branch_id, p_building_id, p_floor_id, v_room.id, v_room.code, v_room.name,
    coalesce(nullif(trim(p_reason), ''), 'Bác sĩ cập nhật phòng khám trong chi nhánh'),
    TRUE, 'active', auth.uid()
  ) RETURNING * INTO v_res;

  UPDATE public.doctors SET
    building_id = p_building_id,
    floor_id = p_floor_id,
    room_object_id = v_room.id,
    room = v_room.code
  WHERE id = v_doc.id;

  IF coalesce(v_doc.room_object_id, '') <> v_room.id
     AND to_regclass('public.location_qr_codes') IS NOT NULL THEN
    UPDATE public.location_qr_codes
    SET status = 'revoked', revoked_at = now(), updated_at = now()
    WHERE doctor_id = v_doc.id AND status = 'active' AND coalesce(room_object_id, '') <> v_room.id;
  END IF;

  IF coalesce(v_doc.room_object_id, '') <> '' AND coalesce(v_doc.room_object_id, '') <> v_room.id
     AND to_regclass('public.notifications') IS NOT NULL THEN
    SELECT full_name INTO v_doc_name FROM public.profiles WHERE id = v_doc.profile_id;
    SELECT name INTO v_bld_name FROM public.indoor_buildings WHERE id = p_building_id;
    SELECT name INTO v_fl_name FROM public.indoor_floors WHERE id = p_floor_id;

    INSERT INTO public.notifications(user_id, channel, category, title, body, deep_link, dedupe_key)
    SELECT DISTINCT
      a.patient_id,
      'in_app',
      'doctor_room_changed',
      'Cập nhật phòng khám của bác sĩ',
      format(
        'BS. %s đã chuyển sang phòng %s (%s · %s). Vui lòng xem chỉ đường mới trước khi đến khám.',
        coalesce(v_doc_name, ''),
        v_room.code,
        coalesce(v_fl_name, ''),
        coalesce(v_bld_name, '')
      ),
      '/client/indoor-nav?appointmentId=' || a.id::text,
      'doctor_room_changed:' || a.id::text || ':' || v_room.id || ':' || extract(epoch from now())::bigint::text
    FROM public.appointments a
    JOIN public.time_slots s ON s.id = a.slot_id
    WHERE a.doctor_id = v_doc.id
      AND a.branch_id = v_doc.branch_id
      AND a.status IN ('pending', 'confirmed')
      AND s.slot_date >= CURRENT_DATE
    ON CONFLICT DO NOTHING;
  END IF;

  PERFORM public.app_sync_doctor_map_objects(v_doc.id);

  PERFORM public.app_audit(
    'doctor', 'doctor_change_room', 'doctor_location_assignment', v_res.id,
    to_jsonb(v_doc), to_jsonb(v_res), coalesce(nullif(trim(p_reason), ''), 'Bác sĩ đổi phòng khám')
  );
  RETURN v_res;
END $$;

REVOKE EXECUTE ON FUNCTION public.app_doctor_change_my_room(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_doctor_change_my_room(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 6. Ensure Realtime publication covers doctors & indoor_map_objects for cross-role live sync
DO $$
DECLARE
  t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['doctors', 'indoor_map_objects', 'doctor_location_assignments'] LOOP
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
