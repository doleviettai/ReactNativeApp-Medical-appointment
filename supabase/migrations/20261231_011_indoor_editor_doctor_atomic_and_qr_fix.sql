-- Atomic doctor locations, incremental map editing and independently replaceable QR anchors.
-- Apply AFTER migrations 004-010. Existing data is preserved. No sample rows are inserted.
BEGIN;
-- Legacy installations use text IDs; bootstrap installations use identity bigint IDs.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.indoor_map_change_history'::regclass AND attname='id' AND atttypid='text'::regtype) THEN
    ALTER TABLE public.indoor_map_change_history ALTER COLUMN id SET DEFAULT 'ich-' || gen_random_uuid()::text;
  END IF;
END $$;
ALTER TABLE public.indoor_nav_nodes ADD COLUMN IF NOT EXISTS anchor_key TEXT;
UPDATE public.indoor_nav_nodes SET anchor_key = id WHERE anchor_key IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS indoor_nodes_version_identity ON public.indoor_nav_nodes(map_version_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS indoor_objects_version_identity ON public.indoor_map_objects(map_version_id,id);

CREATE OR REPLACE FUNCTION public.app_indoor_reachable_nodes(p_version_id TEXT)
RETURNS TABLE(node_id TEXT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE valid_nodes AS (
    SELECT n.* FROM public.indoor_nav_nodes n
    JOIN public.indoor_floors f ON f.id=n.floor_id AND f.building_id=n.building_id
    JOIN public.indoor_buildings b ON b.id=f.building_id
    WHERE n.map_version_id=p_version_id AND n.is_active AND f.is_active AND b.is_active
      AND coalesce(f.status,'active')='active' AND coalesce(b.status,'active')='active'
  ), reached(id) AS (
    SELECT id FROM valid_nodes WHERE node_type IN ('entrance','gate') OR is_public_start
    UNION
    SELECT n.id FROM reached r
    JOIN public.indoor_nav_edges e ON e.map_version_id=p_version_id AND e.is_open AND NOT e.is_restricted
      AND (e.from_node_id=r.id OR (e.is_bidirectional AND e.to_node_id=r.id))
    JOIN valid_nodes n ON n.id=CASE WHEN e.from_node_id=r.id THEN e.to_node_id ELSE e.from_node_id END
  ) SELECT id FROM reached;
$$;

CREATE OR REPLACE FUNCTION public.app_assert_indoor_routable(p_version_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.indoor_nav_nodes WHERE map_version_id=p_version_id AND is_active AND node_type IN ('entrance','gate'))
    OR NOT EXISTS (SELECT 1 FROM public.indoor_nav_edges WHERE map_version_id=p_version_id AND is_open AND NOT is_restricted)
    OR EXISTS (
      SELECT 1 FROM public.indoor_map_objects o WHERE o.map_version_id=p_version_id AND o.is_active AND o.is_visible
      AND o.object_type IN ('room','doctor_office','reception','lab','ultrasound','xray','payment','pharmacy','restroom')
      AND (trim(o.code)='' OR trim(o.name)='' OR o.entry_node_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.app_indoor_reachable_nodes(p_version_id) r WHERE r.node_id=o.entry_node_id
      ))
    ) OR EXISTS (
      SELECT 1 FROM public.indoor_map_objects WHERE map_version_id=p_version_id AND is_active AND trim(code)<>''
      GROUP BY floor_id,lower(trim(code)) HAVING count(*)>1
    ) THEN PERFORM public.app_fail('VALIDATION'); END IF;
END $$;


CREATE OR REPLACE FUNCTION public.app_sync_doctor_map_objects(p_doctor_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.indoor_map_objects o SET doctor_ids=ARRAY(SELECT d FROM unnest(o.doctor_ids) d WHERE d::text<>p_doctor_id::text)
  WHERE p_doctor_id::text=ANY(o.doctor_ids::text[]) AND NOT EXISTS(SELECT 1 FROM public.doctor_location_assignments a WHERE a.doctor_id=p_doctor_id AND a.status='active' AND a.room_object_id=o.id);
  UPDATE public.indoor_map_objects o SET doctor_ids=(jsonb_populate_record(NULL::public.indoor_map_objects,jsonb_build_object('doctor_ids',to_jsonb(o.doctor_ids)||jsonb_build_array(p_doctor_id)))).doctor_ids
  WHERE NOT(p_doctor_id::text=ANY(o.doctor_ids::text[])) AND EXISTS(SELECT 1 FROM public.doctor_location_assignments a WHERE a.doctor_id=p_doctor_id AND a.status='active' AND a.room_object_id=o.id);
END $$;
REVOKE ALL ON FUNCTION public.app_sync_doctor_map_objects(UUID) FROM PUBLIC,anon,authenticated;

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
  IF old_q.status='replaced' OR old_q.replaced_by_id IS NOT NULL THEN PERFORM public.app_fail('ACTION_NOT_ALLOWED'); END IF;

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

  PERFORM public.app_log_qr_history(old_q.id, old_q.branch_id, 'replaced', 'admin', v_reason);
  PERFORM public.app_log_qr_history(new_q.id, new_q.branch_id, 'created', 'admin', 'Thay thế cho ' || old_q.id);
  PERFORM public.app_audit('admin', 'replace_location_qr', 'location_qr_code', new_q.id, to_jsonb(old_q), to_jsonb(new_q), v_reason);
  RETURN new_q;
END $$;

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

  PERFORM 1 FROM public.branches WHERE id=p_branch_id FOR UPDATE;
  IF v_src_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.indoor_map_versions WHERE id=v_src_id AND branch_id=p_branch_id) THEN PERFORM public.app_fail('VALIDATION'); END IF;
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
    auth.uid()
  );

  IF NOT coalesce(p_empty, FALSE) AND v_src_id IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _node_id_map (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL) ON COMMIT DROP;
    TRUNCATE _node_id_map;
    CREATE TEMP TABLE IF NOT EXISTS _object_id_map(old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL) ON COMMIT DROP;
    TRUNCATE _object_id_map;
    INSERT INTO _object_id_map SELECT id, 'obj-' || gen_random_uuid()::text FROM public.indoor_map_objects WHERE map_version_id=v_src_id;
    INSERT INTO _node_id_map(old_id, new_id)
    SELECT id, 'n-' || gen_random_uuid()::text FROM public.indoor_nav_nodes WHERE map_version_id = v_src_id;

    INSERT INTO public.indoor_nav_nodes(
      id, map_version_id, branch_id, building_id, floor_id,
      x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active, anchor_key
    )
    SELECT
      m.new_id, v_new_id, n.branch_id, n.building_id, n.floor_id,
      n.x, n.y, n.node_type, n.label, NULL, n.connector_group_id, n.is_public_start, n.is_active, coalesce(n.anchor_key,n.id)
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
      om.new_id, v_new_id, o.branch_id, o.building_id, o.floor_id, o.object_type,
      o.x, o.y, o.width, o.height,
      coalesce(o.rotation_deg, 0), o.elevation_meters, coalesce(o.metadata, '{}'::jsonb) || jsonb_build_object('physical_object_key',coalesce(o.metadata->>'physical_object_key',o.id)),
      o.code, o.name, o.department, o.specialty_id, o.doctor_ids, o.service_tags, o.description,
      o.is_walkable, o.is_restricted, o.is_active, o.is_visible,
      coalesce(o.is_locked, false), coalesce(o.color, ''), coalesce(o.icon, ''),
      o.linked_floor_id, coalesce(o.verification_status, 'draft'),
      m.new_id, o.sort_order
    FROM public.indoor_map_objects o
    JOIN _object_id_map om ON om.old_id=o.id
    LEFT JOIN _node_id_map m ON m.old_id = o.entry_node_id
    WHERE o.map_version_id = v_src_id;

    UPDATE public.indoor_nav_nodes nn SET room_id=om.new_id
    FROM public.indoor_nav_nodes oldn JOIN _node_id_map nm ON nm.old_id=oldn.id
    JOIN _object_id_map om ON om.old_id=oldn.room_id
    WHERE nn.id=nm.new_id AND nn.map_version_id=v_new_id AND oldn.map_version_id=v_src_id;

    INSERT INTO public.indoor_qr_locations(id,map_version_id,branch_id,building_id,floor_id,node_id,qr_code,label,location_hint,is_active,created_at)
    SELECT q.id,v_new_id,q.branch_id,q.building_id,q.floor_id,nm.new_id,q.qr_code,q.label,q.location_hint,q.is_active,q.created_at
    FROM public.indoor_qr_locations q JOIN _node_id_map nm ON nm.old_id=q.node_id WHERE q.map_version_id=v_src_id;
    UPDATE public.indoor_map_versions SET parent_version_id=v_src_id WHERE id=v_new_id;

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

  INSERT INTO public.indoor_map_change_history(branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    p_branch_id,
    v_new_id,
    'create_draft',
    auth.uid(),
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    'Tạo bản nháp v' || v_next_num::text
  );

  RETURN v_new_id;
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
  v_obj_count INT := jsonb_array_length(coalesce(p_objects, '[]'::jsonb));
  v_node_count INT := jsonb_array_length(coalesce(p_nodes, '[]'::jsonb));
  v_edge_count INT := jsonb_array_length(coalesce(p_edges, '[]'::jsonb));
BEGIN
  PERFORM public.app_require_admin();
  SELECT * INTO v FROM public.indoor_map_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  IF v.status NOT IN ('draft', 'saved', 'published') THEN PERFORM public.app_fail('INDOOR_VERSION_LOCKED'); END IF;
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

  -- Validate shape and exact hierarchy before any write, including inactive rows.
  IF EXISTS (
    SELECT 1 FROM (SELECT o AS item FROM jsonb_array_elements(coalesce(p_objects,'[]')) o UNION ALL SELECT n FROM jsonb_array_elements(coalesce(p_nodes,'[]')) n) j
    LEFT JOIN public.indoor_floors f ON f.id=j.item->>'floor_id' AND f.branch_id=v.branch_id AND f.building_id=j.item->>'building_id'
    WHERE f.id IS NULL OR (j.item->>'x')::float8 < 0 OR (j.item->>'y')::float8 < 0
      OR (j.item->>'x')::float8 > f.width_meters OR (j.item->>'y')::float8 > f.height_meters
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(p_objects,'[]')) o JOIN public.indoor_floors f ON f.id=o->>'floor_id'
    WHERE (o->>'width')::float8 <= 0 OR (o->>'height')::float8 <= 0
      OR (o->>'x')::float8+(o->>'width')::float8>f.width_meters+0.05
      OR (o->>'y')::float8+(o->>'height')::float8>f.height_meters+0.05
  ) THEN PERFORM public.app_fail('VALIDATION'); END IF;
  IF v.status='published' AND EXISTS (
    SELECT 1 FROM public.doctor_location_assignments a WHERE a.branch_id=v.branch_id AND a.status='active'
      AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_objects) o WHERE o->>'id'=a.room_object_id AND coalesce((o->>'is_active')::boolean,true) AND coalesce((o->>'is_visible')::boolean,true) AND NOT coalesce((o->>'is_restricted')::boolean,false))
  ) THEN PERFORM public.app_fail('IN_USE'); END IF;
  -- Replace edges first (no FK children)
  DELETE FROM public.indoor_nav_edges WHERE map_version_id = p_version_id;

  -- Upsert surviving nodes first, then delete ONLY removed nodes (preserves indoor_qr_locations!)
  INSERT INTO public.indoor_nav_nodes(
    id, map_version_id, branch_id, building_id, floor_id,
    x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active, anchor_key
  )
  SELECT
    n->>'id', p_version_id, v.branch_id, n->>'building_id', n->>'floor_id',
    (n->>'x')::double precision, (n->>'y')::double precision,
    n->>'node_type', coalesce(n->>'label', ''),
    NULL, nullif(n->>'connector_group_id', ''),
    coalesce((n->>'is_public_start')::boolean, false),
    coalesce((n->>'is_active')::boolean, true), coalesce(nullif(n->>'anchor_key',''),n->>'id')
  FROM jsonb_array_elements(coalesce(p_nodes, '[]'::jsonb)) AS n
  ON CONFLICT (map_version_id,id) DO UPDATE SET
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

  -- Keep surviving object identities and their references intact.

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
    (jsonb_populate_record(NULL::public.indoor_map_objects,o || jsonb_build_object('specialty_id',nullif(o->>'specialty_id','')))).specialty_id,
    coalesce((jsonb_populate_record(NULL::public.indoor_map_objects,o)).doctor_ids, '{}'),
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
  FROM jsonb_array_elements(coalesce(p_objects, '[]'::jsonb)) AS o
  ON CONFLICT (map_version_id,id) DO UPDATE SET
    building_id=EXCLUDED.building_id,
    floor_id=EXCLUDED.floor_id,
    object_type=EXCLUDED.object_type,
    x=EXCLUDED.x,
    y=EXCLUDED.y,
    width=EXCLUDED.width,
    height=EXCLUDED.height,
    rotation_deg=EXCLUDED.rotation_deg,
    elevation_meters=EXCLUDED.elevation_meters,
    metadata=EXCLUDED.metadata,
    code=EXCLUDED.code,
    name=EXCLUDED.name,
    department=EXCLUDED.department,
    specialty_id=EXCLUDED.specialty_id,
    doctor_ids=EXCLUDED.doctor_ids,
    service_tags=EXCLUDED.service_tags,
    description=EXCLUDED.description,
    is_walkable=EXCLUDED.is_walkable,
    is_restricted=EXCLUDED.is_restricted,
    is_active=EXCLUDED.is_active,
    is_visible=EXCLUDED.is_visible,
    is_locked=EXCLUDED.is_locked,
    color=EXCLUDED.color,
    icon=EXCLUDED.icon,
    linked_floor_id=EXCLUDED.linked_floor_id,
    verification_status=EXCLUDED.verification_status,
    entry_node_id=EXCLUDED.entry_node_id,
    sort_order=EXCLUDED.sort_order;
  DELETE FROM public.indoor_map_objects WHERE map_version_id=p_version_id AND id NOT IN (SELECT o->>'id' FROM jsonb_array_elements(coalesce(p_objects,'[]')) o);
  UPDATE public.indoor_nav_nodes n SET room_id=nullif(j->>'room_id','') FROM jsonb_array_elements(coalesce(p_nodes,'[]')) j WHERE n.map_version_id=p_version_id AND n.id=j->>'id';
  IF EXISTS(SELECT 1 FROM public.indoor_nav_nodes n WHERE n.map_version_id=p_version_id AND n.room_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.indoor_map_objects o WHERE o.id=n.room_id AND o.map_version_id=p_version_id)) THEN PERFORM public.app_fail('VALIDATION'); END IF;
  UPDATE public.location_qr_codes q SET status='revoked',revoked_at=now(),updated_at=now(),revoke_reason='Map anchor removed'
  WHERE q.map_version_id=p_version_id AND q.status='active' AND q.node_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM public.indoor_nav_nodes n WHERE n.map_version_id=p_version_id AND n.id=q.node_id);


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

  IF v.status='published' THEN PERFORM public.app_assert_indoor_routable(p_version_id); PERFORM public.app_rebind_indoor_locations(p_version_id); END IF;
  UPDATE public.indoor_map_versions SET
    title = coalesce(nullif(trim(p_title), ''), title),
    notes = coalesce(p_notes, notes),
    status = CASE WHEN v.status='published' THEN 'published' WHEN p_mark_saved THEN 'saved' ELSE 'draft' END,
    saved_at = CASE WHEN p_mark_saved THEN now() ELSE saved_at END,
    saved_by = CASE WHEN p_mark_saved THEN (jsonb_populate_record(NULL::public.indoor_map_versions,jsonb_build_object('saved_by',auth.uid()))).saved_by ELSE saved_by END,
    updated_at = now()
  WHERE id = p_version_id;
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range OR not_null_violation THEN
    PERFORM public.app_fail('VALIDATION');
END $$;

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
  fallback public.doctor_location_assignments;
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

  IF v_status NOT IN ('active','inactive','archived') THEN PERFORM public.app_fail('VALIDATION'); END IF;
  IF v_status='active' AND NOT EXISTS(SELECT 1 FROM public.doctor_location_assignments WHERE doctor_id=v_doctor_id AND status='active' AND is_primary AND (v_id IS NULL OR id<>v_id)) THEN v_is_primary:=true; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.app_indoor_reachable_nodes(v_pub_ver_id) WHERE node_id=v_room.entry_node_id) THEN PERFORM public.app_fail('VALIDATION'); END IF;
  IF v_id IS NULL AND v_is_primary THEN SELECT id INTO v_id FROM public.doctor_location_assignments WHERE doctor_id=v_doctor_id AND is_primary AND status='active' ORDER BY updated_at DESC LIMIT 1; END IF;
  IF v_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.doctor_location_assignments WHERE id=v_id AND doctor_id=v_doctor_id) THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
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

  IF v_res.is_primary AND v_res.status<>'active' THEN
    UPDATE public.doctor_location_assignments SET is_primary=false WHERE id=v_res.id;
    v_res.is_primary:=false;
    SELECT * INTO fallback FROM public.doctor_location_assignments WHERE doctor_id=v_doctor_id AND id<>v_res.id AND status='active' ORDER BY updated_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.doctor_location_assignments SET is_primary=true WHERE id=fallback.id;
      UPDATE public.doctors SET branch_id=fallback.branch_id,building_id=fallback.building_id,floor_id=fallback.floor_id,room_object_id=fallback.room_object_id,room=fallback.room_code WHERE id=v_doctor_id;
    ELSE UPDATE public.doctors SET building_id=NULL,floor_id=NULL,room_object_id=NULL,room='' WHERE id=v_doctor_id;
    END IF;
    UPDATE public.location_qr_codes SET status='revoked',revoked_at=now(),updated_at=now(),revoke_reason='Primary assignment suspended' WHERE doctor_id=v_doctor_id AND status='active' AND qr_type='doctor_room';
  END IF;
  -- Bidirectional sync on indoor_map_objects.doctor_ids
  PERFORM public.app_sync_doctor_map_objects(v_doctor_id);

  PERFORM public.app_audit(
    'admin', 'update_doctor_location', 'doctor_location_assignment', v_res.id,
    NULL, to_jsonb(v_res), coalesce(trim(p_input->>'schedule_note'), 'Phân công phòng khám bác sĩ')
  );
  RETURN v_res;
END $$;

CREATE OR REPLACE FUNCTION public.app_admin_save_doctor_with_location(p_input JSONB,p_doctor_id UUID DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.doctors; room public.indoor_map_objects; result_id UUID; assignment_id TEXT;
BEGIN
  PERFORM public.app_require_admin();
  IF p_doctor_id IS NOT NULL THEN
    SELECT * INTO d FROM public.doctors WHERE id=p_doctor_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
  END IF;
  SELECT o.* INTO room FROM public.indoor_map_objects o JOIN public.indoor_map_versions v ON v.id=o.map_version_id AND v.status='published'
  WHERE o.id=p_input->>'room_object_id' AND o.branch_id=p_input->>'branch_id'
    AND o.building_id=p_input->>'building_id' AND o.floor_id=p_input->>'floor_id'
    AND o.object_type IN ('room','doctor_office') AND o.is_active AND o.is_visible AND NOT o.is_restricted;
  IF NOT FOUND OR room.entry_node_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.app_indoor_reachable_nodes(room.map_version_id) WHERE node_id=room.entry_node_id) THEN PERFORM public.app_fail('VALIDATION'); END IF;
  result_id:=public.admin_save_doctor(p_doctor_id,CASE WHEN p_doctor_id IS NULL THEN (p_input->>'profile_id')::uuid ELSE NULL END,
    trim(p_input->>'full_name'),nullif(trim(p_input->>'phone'),''),nullif(p_input->>'avatar_url',''),(p_input->>'specialty_id')::bigint,
    CASE WHEN d.id IS NOT NULL THEN coalesce(nullif(d.room,''),room.code) ELSE room.code END,
    (p_input->>'years_experience')::smallint,(p_input->>'consultation_fee')::numeric,trim(p_input->>'bio'),(p_input->>'is_active')::boolean);
  SELECT id INTO assignment_id FROM public.doctor_location_assignments WHERE doctor_id=result_id AND is_primary AND status='active' ORDER BY updated_at DESC LIMIT 1;
  PERFORM public.app_admin_save_doctor_assignment(jsonb_build_object('id',assignment_id,'doctor_id',result_id,
    'branch_id',room.branch_id,'building_id',room.building_id,'floor_id',room.floor_id,'room_object_id',room.id,
    'is_primary',true,'replace_primary',true,'status','active','schedule_note',coalesce(p_input->>'location_schedule_note',
      (SELECT schedule_note FROM public.doctor_location_assignments WHERE id=assignment_id),'')));
  IF NOT EXISTS(SELECT 1 FROM public.doctors saved_doc WHERE saved_doc.id=result_id AND saved_doc.room_object_id=room.id AND saved_doc.branch_id=room.branch_id AND saved_doc.room=room.code) THEN PERFORM public.app_fail('CONFLICT'); END IF;
  RETURN result_id;
END $$;

DROP FUNCTION IF EXISTS public.app_admin_delete_indoor_version(TEXT,TEXT);
CREATE OR REPLACE FUNCTION public.app_admin_delete_indoor_version(
  p_version_id TEXT,
  p_reason TEXT DEFAULT '',
  p_revoke_qrs BOOLEAN DEFAULT FALSE
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.indoor_map_versions;
  v_active_qrs INT := 0;
  assignment_id TEXT;
  revoked_qr RECORD;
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
    IF v_active_qrs > 0 AND NOT coalesce(p_revoke_qrs,FALSE) THEN
      PERFORM public.app_fail('IN_USE');
    END IF;
  END IF;

  FOR revoked_qr IN SELECT id,branch_id FROM public.location_qr_codes WHERE map_version_id=p_version_id AND status='active' LOOP
    PERFORM public.app_log_qr_history(revoked_qr.id,revoked_qr.branch_id,'revoked','admin',v_reason);
  END LOOP;
  FOR assignment_id IN SELECT a.id FROM public.doctor_location_assignments a JOIN public.indoor_map_objects o ON o.id=a.room_object_id WHERE o.map_version_id=p_version_id LOOP
    PERFORM public.app_admin_delete_doctor_assignment(assignment_id,v_reason);
  END LOOP;
  UPDATE public.doctors d SET room_object_id=NULL,building_id=NULL,floor_id=NULL,room=''
  WHERE EXISTS(SELECT 1 FROM public.indoor_map_objects o WHERE o.map_version_id=p_version_id AND o.id=d.room_object_id);
  UPDATE public.location_qr_codes SET status=CASE WHEN status='active' THEN 'revoked' ELSE status END,
    revoked_at=CASE WHEN status='active' THEN now() ELSE revoked_at END,
    revoke_reason=CASE WHEN status='active' THEN v_reason ELSE revoke_reason END,
    updated_at=now(),map_version_id=NULL,node_id=NULL,room_object_id=NULL WHERE map_version_id=p_version_id;
  -- Preserve change history rows by detaching version FK if present
  UPDATE public.indoor_map_change_history
  SET map_version_id = NULL
  WHERE map_version_id = p_version_id;

  DELETE FROM public.indoor_map_versions WHERE id = p_version_id;

  INSERT INTO public.indoor_map_change_history(branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    v.branch_id,
    NULL,
    'save_draft',
    auth.uid(),
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    'Xóa phiên bản v' || v.version_number::text || ' (' || v.title || '): ' || v_reason
  );

  PERFORM public.app_audit('admin', 'delete_indoor_map_version', 'indoor_map_version', p_version_id, to_jsonb(v), NULL, v_reason);
  RETURN jsonb_build_object('deleted', true, 'id', p_version_id);
END $$;

-- Move operational links to the newly published version by physical identity.
CREATE OR REPLACE FUNCTION public.app_rebind_indoor_locations(p_version_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE branch TEXT; a public.doctor_location_assignments; old_room public.indoor_map_objects;
  target public.indoor_map_objects; q public.location_qr_codes; old_node public.indoor_nav_nodes;
  target_node TEXT; matches INT; doc_id UUID;
BEGIN
  SELECT branch_id INTO branch FROM public.indoor_map_versions WHERE id=p_version_id;
  FOR a IN SELECT * FROM public.doctor_location_assignments WHERE branch_id=branch AND status='active' FOR UPDATE LOOP
    SELECT * INTO old_room FROM public.indoor_map_objects WHERE id=a.room_object_id ORDER BY (map_version_id=p_version_id) DESC LIMIT 1;
    SELECT * INTO target FROM public.indoor_map_objects o
    WHERE o.map_version_id=p_version_id AND o.building_id=a.building_id AND o.floor_id=a.floor_id AND o.is_active AND o.is_visible AND NOT o.is_restricted AND o.object_type IN ('room','doctor_office')
      AND (o.id=a.room_object_id OR o.metadata->>'physical_object_key'=coalesce(old_room.metadata->>'physical_object_key',old_room.id)
        OR lower(trim(o.code))=lower(trim(a.room_code)))
    ORDER BY (o.id=a.room_object_id) DESC,(o.metadata->>'physical_object_key'=coalesce(old_room.metadata->>'physical_object_key',old_room.id)) DESC NULLS LAST LIMIT 1;
    IF NOT FOUND OR target.entry_node_id IS NULL THEN PERFORM public.app_fail('IN_USE'); END IF;
    UPDATE public.doctor_location_assignments SET room_object_id=target.id,room_code=target.code,room_name=target.name,updated_at=now() WHERE id=a.id;
    IF a.is_primary THEN UPDATE public.doctors SET room_object_id=target.id,room=target.code,building_id=target.building_id,floor_id=target.floor_id WHERE id=a.doctor_id; END IF;
  END LOOP;
  FOR q IN SELECT * FROM public.location_qr_codes WHERE branch_id=branch AND status='active' FOR UPDATE LOOP
    target_node:=NULL;
    IF q.room_object_id IS NOT NULL OR q.room_code<>'' THEN
      SELECT * INTO old_room FROM public.indoor_map_objects WHERE id=q.room_object_id AND (q.map_version_id IS NULL OR map_version_id=q.map_version_id) LIMIT 1;
      SELECT * INTO target FROM public.indoor_map_objects o WHERE o.map_version_id=p_version_id
        AND (q.building_id IS NULL OR o.building_id=q.building_id) AND (q.floor_id IS NULL OR o.floor_id=q.floor_id)
        AND (o.id=q.room_object_id OR o.metadata->>'physical_object_key'=coalesce(old_room.metadata->>'physical_object_key',old_room.id)
          OR (q.room_code<>'' AND lower(trim(o.code))=lower(trim(q.room_code))))
        ORDER BY (o.id=q.room_object_id) DESC LIMIT 1;
      IF FOUND AND target.is_active AND target.is_visible AND NOT target.is_restricted THEN
        target_node:=target.entry_node_id;
        UPDATE public.location_qr_codes SET room_object_id=target.id,room_code=target.code,building_id=target.building_id,floor_id=target.floor_id WHERE id=q.id;
      END IF;
    ELSIF q.node_id IS NOT NULL THEN
      SELECT * INTO old_node FROM public.indoor_nav_nodes WHERE id=q.node_id AND (q.map_version_id IS NULL OR map_version_id=q.map_version_id) LIMIT 1;
      SELECT count(*),min(n.id) INTO matches,target_node FROM public.indoor_nav_nodes n WHERE n.map_version_id=p_version_id AND n.is_active
        AND n.building_id=q.building_id AND n.floor_id=q.floor_id
        AND (n.id=q.node_id OR n.anchor_key=coalesce(old_node.anchor_key,old_node.id));
      IF matches<>1 THEN
        SELECT count(*),min(n.id) INTO matches,target_node FROM public.indoor_nav_nodes n WHERE n.map_version_id=p_version_id AND n.is_active
          AND n.building_id=old_node.building_id AND n.floor_id=old_node.floor_id
          AND n.node_type=old_node.node_type AND n.label=old_node.label AND n.x=old_node.x AND n.y=old_node.y;
        IF matches<>1 THEN target_node:=NULL; END IF;
      END IF;
    END IF;
    IF target_node IS NULL AND (q.node_id IS NOT NULL OR q.room_object_id IS NOT NULL OR q.qr_type IN ('indoor_location','room','reception','doctor_room')) THEN
      UPDATE public.location_qr_codes SET status='revoked',revoked_at=now(),updated_at=now(),revoke_reason='Physical anchor removed from published map' WHERE id=q.id;
      PERFORM public.app_log_qr_history(q.id,q.branch_id,'revoked','admin','Physical anchor removed from published map');
    ELSE
      UPDATE public.location_qr_codes SET node_id=target_node,map_version_id=p_version_id,updated_at=now() WHERE id=q.id;
    END IF;
  END LOOP;
  FOR doc_id IN SELECT DISTINCT doctor_id FROM public.doctor_location_assignments WHERE branch_id=branch LOOP PERFORM public.app_sync_doctor_map_objects(doc_id); END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.app_rebind_indoor_locations(TEXT) FROM PUBLIC,anon,authenticated;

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

  PERFORM public.app_assert_indoor_routable(p_version_id);
  UPDATE public.indoor_map_versions
  SET status = 'archived', archived_at = now(), updated_at = now()
  WHERE branch_id = v.branch_id AND status = 'published' AND id <> p_version_id;

  UPDATE public.indoor_map_versions
  SET status = 'published', archived_at = NULL, published_at = now(), published_by = auth.uid(), updated_at = now()
  WHERE id = p_version_id
  RETURNING * INTO v;

  PERFORM public.app_rebind_indoor_locations(p_version_id);
  INSERT INTO public.indoor_map_change_history(branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    v.branch_id,
    v.id,
    CASE WHEN v_was_archived THEN 'rollback_map' ELSE 'publish_map' END,
    auth.uid(),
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
  resolved_node_id TEXT; old_node public.indoor_nav_nodes; live_node public.indoor_nav_nodes; v_matches INT;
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
  IF NOT FOUND OR NOT br.is_active OR coalesce(br.status,'active')<>'active' THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'ROOM_CLOSED', 'qrBranchId', q.branch_id);
  END IF;

  SELECT * INTO pub_ver FROM public.indoor_map_versions WHERE branch_id = q.branch_id AND status = 'published' LIMIT 1;

  IF q.qr_type IN ('indoor_location', 'reception', 'room', 'doctor_room') AND pub_ver.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'errorCode', 'MAP_UNPUBLISHED', 'qrBranchId', q.branch_id);
  END IF;

  IF q.building_id IS NOT NULL THEN
    SELECT * INTO bld FROM public.indoor_buildings WHERE id = q.building_id AND is_active = TRUE AND coalesce(status,'active')='active';
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id); END IF;
  END IF;
  IF q.floor_id IS NOT NULL THEN
    SELECT * INTO fl FROM public.indoor_floors WHERE id = q.floor_id AND is_active = TRUE AND coalesce(status,'active')='active';
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id); END IF;
  END IF;

  resolved_node_id := q.node_id;

  IF pub_ver.id IS NOT NULL AND (q.room_object_id IS NOT NULL OR q.room_code <> '') THEN
    SELECT * INTO room_obj FROM public.indoor_map_objects WHERE map_version_id=pub_ver.id AND id=q.room_object_id;
    IF NOT FOUND AND q.room_code<>'' THEN
      SELECT count(*) INTO v_matches FROM public.indoor_map_objects o WHERE o.map_version_id=pub_ver.id
        AND (q.building_id IS NULL OR o.building_id=q.building_id) AND (q.floor_id IS NULL OR o.floor_id=q.floor_id)
        AND lower(trim(o.code))=lower(trim(q.room_code));
      IF v_matches=1 THEN SELECT * INTO room_obj FROM public.indoor_map_objects o WHERE o.map_version_id=pub_ver.id
        AND (q.building_id IS NULL OR o.building_id=q.building_id) AND (q.floor_id IS NULL OR o.floor_id=q.floor_id)
        AND lower(trim(o.code))=lower(trim(q.room_code)); END IF;
    END IF;
    IF room_obj.id IS NULL OR NOT room_obj.is_active OR NOT room_obj.is_visible OR room_obj.is_restricted THEN
      RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id);
    END IF;
    resolved_node_id:=room_obj.entry_node_id;
  END IF;
  IF resolved_node_id IS NOT NULL AND pub_ver.id IS NOT NULL THEN
    SELECT * INTO live_node FROM public.indoor_nav_nodes WHERE id=resolved_node_id AND map_version_id=pub_ver.id AND is_active;
    IF NOT FOUND THEN
      SELECT * INTO old_node FROM public.indoor_nav_nodes WHERE id=q.node_id AND (q.map_version_id IS NULL OR map_version_id=q.map_version_id) LIMIT 1;
      SELECT count(*) INTO v_matches FROM public.indoor_nav_nodes WHERE map_version_id=pub_ver.id AND is_active AND anchor_key=coalesce(old_node.anchor_key,old_node.id);
      IF v_matches=1 THEN SELECT * INTO live_node FROM public.indoor_nav_nodes WHERE map_version_id=pub_ver.id AND is_active AND anchor_key=coalesce(old_node.anchor_key,old_node.id); END IF;
    END IF;
    resolved_node_id:=live_node.id;
    IF live_node.id IS NOT NULL THEN
      SELECT * INTO bld FROM public.indoor_buildings WHERE id=live_node.building_id AND is_active AND coalesce(status,'active')='active';
      SELECT * INTO fl FROM public.indoor_floors WHERE id=live_node.floor_id AND is_active AND coalesce(status,'active')='active';
      IF bld.id IS NULL OR fl.id IS NULL THEN resolved_node_id:=NULL; END IF;
    END IF;
  END IF;
  IF q.qr_type IN ('indoor_location','room','reception','doctor_room') AND resolved_node_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id);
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

CREATE OR REPLACE FUNCTION public.app_enforce_indoor_floor_bounds()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.width_meters<=0 OR NEW.height_meters<=0 OR NEW.width_meters::text IN ('NaN','Infinity','-Infinity') OR NEW.height_meters::text IN ('NaN','Infinity','-Infinity')
    OR EXISTS(SELECT 1 FROM public.indoor_map_objects o WHERE o.floor_id=NEW.id AND (
      o.building_id<>NEW.building_id OR o.branch_id<>NEW.branch_id OR o.x+o.width>NEW.width_meters+0.05 OR o.y+o.height>NEW.height_meters+0.05))
    OR EXISTS(SELECT 1 FROM public.indoor_nav_nodes n WHERE n.floor_id=NEW.id AND (n.building_id<>NEW.building_id OR n.branch_id<>NEW.branch_id OR n.x>NEW.width_meters OR n.y>NEW.height_meters))
    THEN PERFORM public.app_fail('VALIDATION'); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS indoor_floor_bounds ON public.indoor_floors;
CREATE TRIGGER indoor_floor_bounds BEFORE UPDATE OF width_meters,height_meters,building_id,branch_id ON public.indoor_floors FOR EACH ROW EXECUTE FUNCTION public.app_enforce_indoor_floor_bounds();
REVOKE ALL ON FUNCTION public.app_enforce_indoor_floor_bounds() FROM PUBLIC,anon,authenticated;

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

  INSERT INTO public.indoor_map_change_history(branch_id, map_version_id, action, actor_id, actor_name, summary)
  VALUES (
    v.branch_id,
    v.id,
    'rollback_map',
    auth.uid(),
    coalesce((SELECT full_name FROM public.profiles WHERE id = auth.uid()), 'Admin'),
    'Thu hồi bản chính thức v' || v.version_number::text || ': ' || v_reason
  );

  PERFORM public.app_audit('admin', 'unpublish_indoor_map', 'indoor_map_version', v.id, NULL, to_jsonb(v), v_reason);
  RETURN v;
END $$;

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

  IF NOT EXISTS(SELECT 1 FROM public.app_indoor_reachable_nodes(v_pub_ver_id) WHERE node_id=v_room.entry_node_id) THEN PERFORM public.app_fail('VALIDATION'); END IF;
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
CREATE OR REPLACE FUNCTION public.app_doctor_save_professional_with_location(p_input JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.doctors; fee NUMERIC := (p_input->>'consultation_fee')::numeric;
BEGIN
  IF NOT public.has_required_aal() THEN PERFORM public.app_fail('FORBIDDEN'); END IF;
  SELECT * INTO d FROM public.doctors WHERE profile_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.app_fail('FORBIDDEN'); END IF;
  IF fee IS NULL OR fee<1000 OR fee>999999999999 OR fee<>trunc(fee) OR fee::text IN ('NaN','Infinity','-Infinity') THEN PERFORM public.app_fail('VALIDATION'); END IF;
  IF nullif(p_input->>'room_object_id','') IS NOT NULL AND (p_input->>'room_object_id') IS DISTINCT FROM d.room_object_id THEN
    PERFORM public.app_doctor_change_my_room(p_input->>'building_id',p_input->>'floor_id',p_input->>'room_object_id','Doctor profile room update');
    SELECT * INTO d FROM public.doctors WHERE id=d.id;
  END IF;
  PERFORM public.doctor_update_profile('{}'::jsonb,jsonb_build_object('bio',left(trim(p_input->>'bio'),4000),'room',d.room,'consultation_fee',fee));
END $$;
REVOKE ALL ON FUNCTION public.app_doctor_save_professional_with_location(JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_doctor_save_professional_with_location(JSONB) TO authenticated;

-- Internal helpers never expose unpublished maps through RPC.
REVOKE ALL ON FUNCTION public.app_indoor_reachable_nodes(TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.app_assert_indoor_routable(TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.app_admin_save_doctor_with_location(JSONB,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_save_doctor_with_location(JSONB,UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.app_admin_delete_indoor_version(TEXT,TEXT,BOOLEAN) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_delete_indoor_version(TEXT,TEXT,BOOLEAN) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
