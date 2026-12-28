-- Apply after 011. Physical rooms are shared by the branch; geometry remains per drawing.
-- All writes below are transactional and keep existing sticker tokens unchanged.
BEGIN;

-- Renaming a physical room does not invalidate its doctor stickers.
CREATE OR REPLACE FUNCTION public.app_on_doctor_room_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r RECORD;
BEGIN
  IF row(NEW.branch_id, NEW.is_active) IS DISTINCT FROM row(OLD.branch_id, OLD.is_active)
    OR (NEW.room IS DISTINCT FROM OLD.room AND (NEW.room_object_id IS NULL
      OR NEW.room_object_id IS DISTINCT FROM OLD.room_object_id
      OR NEW.building_id IS DISTINCT FROM OLD.building_id OR NEW.floor_id IS DISTINCT FROM OLD.floor_id)) THEN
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
REVOKE ALL ON FUNCTION public.app_on_doctor_room_change() FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION public.app_sync_branch_room(p_room JSONB, p_previous JSONB DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.indoor_map_objects; old_room public.indoor_map_objects; v public.indoor_map_versions;
  target public.indoor_map_objects; source_node public.indoor_nav_nodes; mapped_node TEXT;
  physical_key TEXT; copy_id TEXT;
BEGIN
  s:=jsonb_populate_record(NULL::public.indoor_map_objects,p_room);
  old_room:=jsonb_populate_record(NULL::public.indoor_map_objects,coalesce(p_previous,p_room));
  physical_key:=coalesce(old_room.metadata->>'physical_object_key',old_room.branch_id||':'||old_room.floor_id||':'||lower(trim(old_room.code)));
  -- Serializes catalog edits and version saves for the same branch.
  PERFORM pg_advisory_xact_lock(hashtextextended(s.branch_id,12));
  SELECT * INTO source_node FROM public.indoor_nav_nodes WHERE id=s.entry_node_id AND map_version_id=s.map_version_id;
  FOR v IN SELECT * FROM public.indoor_map_versions WHERE branch_id=s.branch_id ORDER BY id FOR UPDATE LOOP
    SELECT * INTO target FROM public.indoor_map_objects o WHERE o.map_version_id=v.id AND o.branch_id=s.branch_id
      AND o.building_id=s.building_id AND o.floor_id=s.floor_id AND o.object_type IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy')
      AND (o.id=old_room.id OR o.metadata->>'physical_object_key'=physical_key OR lower(trim(o.code))=lower(trim(old_room.code))) LIMIT 1;
    IF FOUND THEN
      UPDATE public.indoor_map_objects SET code=s.code,name=s.name,object_type=s.object_type,department=s.department,description=s.description,
        specialty_id=s.specialty_id,service_tags=s.service_tags,is_active=s.is_active,is_visible=s.is_visible,is_restricted=s.is_restricted,
        metadata=coalesce(metadata,'{}')||jsonb_build_object('physical_object_key',physical_key,'catalog_deleted',coalesce((s.metadata->>'catalog_deleted')::boolean,false))
      WHERE id=target.id AND map_version_id=v.id;
    ELSIF NOT coalesce((s.metadata->>'catalog_deleted')::boolean,false) THEN
      mapped_node:=NULL;
      IF source_node.id IS NOT NULL THEN
        SELECT n.id INTO mapped_node FROM public.indoor_nav_nodes n WHERE n.map_version_id=v.id AND n.branch_id=s.branch_id
          AND n.floor_id=s.floor_id AND n.building_id=s.building_id AND n.is_active
          AND coalesce(n.anchor_key,n.id)=coalesce(source_node.anchor_key,source_node.id) LIMIT 1;
      END IF;
      copy_id:=CASE WHEN v.id=s.map_version_id AND NOT EXISTS(SELECT 1 FROM public.indoor_map_objects WHERE id=s.id) THEN s.id ELSE 'obj-'||gen_random_uuid()::text END;
      INSERT INTO public.indoor_map_objects SELECT (jsonb_populate_record(NULL::public.indoor_map_objects,
        to_jsonb(s)||jsonb_build_object('id',copy_id,'map_version_id',v.id,'entry_node_id',mapped_node,
          'metadata',coalesce(s.metadata,'{}')||jsonb_build_object('physical_object_key',physical_key)))).*;
    END IF;
    UPDATE public.indoor_map_versions SET updated_at=clock_timestamp() WHERE id=v.id;
  END LOOP;
  UPDATE public.doctor_location_assignments a SET room_code=s.code,room_name=s.name,updated_at=now()
    WHERE a.branch_id=s.branch_id AND a.floor_id=s.floor_id AND a.building_id=s.building_id
      AND (a.room_object_id=old_room.id OR lower(trim(a.room_code))=lower(trim(old_room.code)));
  UPDATE public.doctors d SET room=s.code WHERE d.branch_id=s.branch_id AND d.floor_id=s.floor_id AND d.building_id=s.building_id
    AND (d.room_object_id=old_room.id OR lower(trim(d.room))=lower(trim(old_room.code)));
  UPDATE public.location_qr_codes q SET room_code=s.code,updated_at=now(),
    status=CASE WHEN NOT s.is_active OR coalesce((s.metadata->>'catalog_deleted')::boolean,false) THEN 'revoked' ELSE q.status END,
    revoked_at=CASE WHEN NOT s.is_active OR coalesce((s.metadata->>'catalog_deleted')::boolean,false) THEN now() ELSE q.revoked_at END
    WHERE q.branch_id=s.branch_id AND q.floor_id=s.floor_id AND q.building_id=s.building_id
      AND (q.room_object_id=old_room.id OR lower(trim(q.room_code))=lower(trim(old_room.code)));
END $$;
REVOKE ALL ON FUNCTION public.app_sync_branch_room(JSONB,JSONB) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.app_admin_save_branch_room(p_room JSONB,p_delete BOOLEAN DEFAULT FALSE)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE original public.indoor_map_objects; room public.indoor_map_objects; floor public.indoor_floors;
  ver public.indoor_map_versions; identity_key TEXT;
BEGIN
  PERFORM public.app_require_admin();
  IF nullif(p_room->>'id','') IS NOT NULL THEN
    SELECT * INTO original FROM public.indoor_map_objects WHERE id=p_room->>'id' FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
    IF original.object_type NOT IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy') THEN PERFORM public.app_fail('VALIDATION'); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(original.branch_id,12));
    room:=original;
    IF p_delete THEN
      IF EXISTS(SELECT 1 FROM public.doctor_location_assignments a WHERE a.branch_id=original.branch_id AND a.floor_id=original.floor_id
          AND a.building_id=original.building_id AND a.status='active' AND (a.room_object_id=original.id OR lower(trim(a.room_code))=lower(trim(original.code))))
        OR EXISTS(SELECT 1 FROM public.doctors d WHERE d.branch_id=original.branch_id AND d.floor_id=original.floor_id AND d.building_id=original.building_id
          AND d.is_active AND (d.room_object_id=original.id OR lower(trim(d.room))=lower(trim(original.code)))) THEN PERFORM public.app_fail('IN_USE'); END IF;
      room.is_active:=FALSE; room.is_visible:=FALSE; room.metadata:=coalesce(room.metadata,'{}')||'{"catalog_deleted":true}'::jsonb;
      PERFORM public.app_sync_branch_room(to_jsonb(room),to_jsonb(original));
      PERFORM public.app_audit('admin','delete_branch_room','indoor_room',original.id,to_jsonb(original),to_jsonb(room),'Delete physical room');
      RETURN;
    END IF;
    IF room.branch_id IS DISTINCT FROM p_room->>'branch_id' OR room.building_id IS DISTINCT FROM p_room->>'building_id' OR room.floor_id IS DISTINCT FROM p_room->>'floor_id' THEN PERFORM public.app_fail('VALIDATION'); END IF;
  ELSE
    IF p_delete THEN PERFORM public.app_fail('NOT_FOUND'); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_room->>'branch_id',12));
    SELECT * INTO ver FROM public.indoor_map_versions WHERE branch_id=p_room->>'branch_id' ORDER BY (status='published') DESC,version_number DESC LIMIT 1;
    IF NOT FOUND THEN
      ver.id:=public.app_admin_create_indoor_draft(p_room->>'branch_id','Danh mục chi nhánh','',NULL,TRUE);
    END IF;
    room:=jsonb_populate_record(NULL::public.indoor_map_objects,p_room||jsonb_build_object('id','obj-'||gen_random_uuid()::text,
      'map_version_id',ver.id,'object_type','room','specialty_id',NULL,'doctor_ids','[]'::jsonb,'service_tags','[]'::jsonb,
      'description','','department',coalesce(p_room->>'department',''),'is_walkable',FALSE,'is_restricted',FALSE,'is_active',TRUE,'is_visible',TRUE,
      'entry_node_id',NULL,'sort_order',0,'metadata','{}'::jsonb,'rotation_deg',0,'is_locked',FALSE,'color','','icon','','verification_status','draft','created_at',now(),'updated_at',now()));
  END IF;
  SELECT f.* INTO floor FROM public.indoor_floors f JOIN public.indoor_buildings b ON b.id=f.building_id
    WHERE f.id=room.floor_id AND f.branch_id=room.branch_id AND f.building_id=room.building_id AND f.is_active AND b.is_active
      AND coalesce(f.status,'active')='active' AND coalesce(b.status,'active')='active';
  IF NOT FOUND THEN PERFORM public.app_fail('VALIDATION'); END IF;
  room.code:=trim(coalesce(p_room->>'code','')); room.name:=trim(coalesce(p_room->>'name',''));
  room.department:=coalesce(p_room->>'department',room.department,'');
  room.description:=coalesce(p_room->>'description',room.description,'');
  IF room.code='' OR room.name='' OR room.x IS NULL OR room.y IS NULL OR room.width IS NULL OR room.height IS NULL
    OR room.x<0 OR room.y<0 OR room.width<=0 OR room.height<=0 OR room.x+room.width>floor.width_meters OR room.y+room.height>floor.height_meters THEN PERFORM public.app_fail('VALIDATION'); END IF;
  identity_key:=coalesce(original.metadata->>'physical_object_key',original.branch_id||':'||original.floor_id||':'||lower(trim(original.code)));
  IF EXISTS(SELECT 1 FROM public.indoor_map_objects o WHERE o.branch_id=room.branch_id AND o.floor_id=room.floor_id
    AND NOT coalesce((o.metadata->>'catalog_deleted')::boolean,false) AND lower(trim(o.code))=lower(room.code)
    AND (original.id IS NULL OR NOT(o.id=original.id OR o.metadata->>'physical_object_key'=identity_key OR lower(trim(o.code))=lower(trim(original.code))))) THEN PERFORM public.app_fail('NAME_TAKEN'); END IF;
  PERFORM public.app_sync_branch_room(to_jsonb(room),CASE WHEN original.id IS NULL THEN NULL ELSE to_jsonb(original) END);
  PERFORM public.app_audit('admin','save_branch_room','indoor_room',room.id,to_jsonb(original),to_jsonb(room),'Update branch catalog');
END $$;
REVOKE ALL ON FUNCTION public.app_admin_save_branch_room(JSONB,BOOLEAN) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_save_branch_room(JSONB,BOOLEAN) TO authenticated;

DO $$ BEGIN
  IF to_regprocedure('public.app_admin_create_indoor_draft_layout(text,text,text,text,boolean)') IS NULL THEN
    ALTER FUNCTION public.app_admin_create_indoor_draft(TEXT,TEXT,TEXT,TEXT,BOOLEAN) RENAME TO app_admin_create_indoor_draft_layout;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_admin_create_indoor_draft_layout(TEXT,TEXT,TEXT,TEXT,BOOLEAN) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.app_admin_create_indoor_draft(
  p_branch_id TEXT,p_title TEXT DEFAULT '',p_notes TEXT DEFAULT '',p_source_id TEXT DEFAULT NULL,p_empty BOOLEAN DEFAULT FALSE
) RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result TEXT; room JSONB;
BEGIN
  PERFORM public.app_require_admin();
  PERFORM pg_advisory_xact_lock(hashtextextended(p_branch_id,12));
  result:=public.app_admin_create_indoor_draft_layout(p_branch_id,p_title,p_notes,p_source_id,p_empty);
  FOR room IN SELECT payload FROM (
    SELECT DISTINCT ON (o.floor_id,lower(trim(o.code))) to_jsonb(o) AS payload
    FROM public.indoor_map_objects o JOIN public.indoor_map_versions v ON v.id=o.map_version_id
    WHERE o.branch_id=p_branch_id AND o.object_type IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy')
      AND NOT coalesce((o.metadata->>'catalog_deleted')::boolean,false)
    ORDER BY o.floor_id,lower(trim(o.code)),(v.status='published') DESC,v.updated_at DESC,o.id
  ) catalog LOOP PERFORM public.app_sync_branch_room(room); END LOOP;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.app_admin_create_indoor_draft(TEXT,TEXT,TEXT,TEXT,BOOLEAN) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_create_indoor_draft(TEXT,TEXT,TEXT,TEXT,BOOLEAN) TO authenticated;

-- Wrap the existing validated editor write so all room catalog changes commit together.
DO $$ BEGIN
  IF to_regprocedure('public.app_admin_save_indoor_draft_contents(text,timestamp with time zone,jsonb,jsonb,jsonb,text,text,boolean)') IS NULL THEN
    ALTER FUNCTION public.app_admin_save_indoor_draft(TEXT,TIMESTAMPTZ,JSONB,JSONB,JSONB,TEXT,TEXT,BOOLEAN) RENAME TO app_admin_save_indoor_draft_contents;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_admin_save_indoor_draft_contents(TEXT,TIMESTAMPTZ,JSONB,JSONB,JSONB,TEXT,TEXT,BOOLEAN) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.app_admin_save_indoor_draft(
  p_version_id TEXT,p_expected_updated_at TIMESTAMPTZ,p_objects JSONB,p_nodes JSONB,p_edges JSONB,
  p_title TEXT DEFAULT NULL,p_notes TEXT DEFAULT NULL,p_mark_saved BOOLEAN DEFAULT TRUE
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE before_rooms JSONB; old_room JSONB; room JSONB; branch TEXT;
BEGIN
  PERFORM public.app_require_admin();
  SELECT branch_id INTO branch FROM public.indoor_map_versions WHERE id=p_version_id;
  PERFORM pg_advisory_xact_lock(hashtextextended(branch,12));
  SELECT coalesce(jsonb_agg(to_jsonb(o)),'[]') INTO before_rooms FROM public.indoor_map_objects o WHERE map_version_id=p_version_id
    AND object_type IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy');
  FOR old_room IN SELECT x FROM jsonb_array_elements(before_rooms) x WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_objects) o WHERE o->>'id'=x->>'id' AND o->>'object_type' IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy')) LOOP
    IF EXISTS(SELECT 1 FROM public.doctors d WHERE d.branch_id=old_room->>'branch_id' AND d.building_id=old_room->>'building_id' AND d.floor_id=old_room->>'floor_id' AND d.is_active
      AND (d.room_object_id=old_room->>'id' OR lower(trim(d.room))=lower(trim(old_room->>'code'))))
      OR EXISTS(SELECT 1 FROM public.doctor_location_assignments a WHERE a.branch_id=old_room->>'branch_id' AND a.building_id=old_room->>'building_id' AND a.floor_id=old_room->>'floor_id' AND a.status='active'
      AND (a.room_object_id=old_room->>'id' OR lower(trim(a.room_code))=lower(trim(old_room->>'code')))) THEN PERFORM public.app_fail('IN_USE'); END IF;
  END LOOP;
  PERFORM public.app_admin_save_indoor_draft_contents(p_version_id,p_expected_updated_at,p_objects,p_nodes,p_edges,p_title,p_notes,p_mark_saved);
  FOR room IN SELECT to_jsonb(o) FROM public.indoor_map_objects o WHERE map_version_id=p_version_id
    AND object_type IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy') LOOP
    SELECT x INTO old_room FROM jsonb_array_elements(before_rooms) x WHERE x->>'id'=room->>'id';
    IF old_room IS NULL OR (room - ARRAY['x','y','width','height','entry_node_id','metadata','doctor_ids']) IS DISTINCT FROM
      (old_room - ARRAY['x','y','width','height','entry_node_id','metadata','doctor_ids']) THEN
      PERFORM public.app_sync_branch_room(room,old_room);
    END IF;
  END LOOP;
  FOR old_room IN SELECT x FROM jsonb_array_elements(before_rooms) x WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_objects) o WHERE o->>'id'=x->>'id' AND o->>'object_type' IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy')) LOOP
    PERFORM public.app_sync_branch_room(old_room||jsonb_build_object('is_active',FALSE,'is_visible',FALSE,'metadata',coalesce(old_room->'metadata','{}')||'{"catalog_deleted":true}'::jsonb),old_room);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.app_admin_save_indoor_draft(TEXT,TIMESTAMPTZ,JSONB,JSONB,JSONB,TEXT,TEXT,BOOLEAN) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_admin_save_indoor_draft(TEXT,TIMESTAMPTZ,JSONB,JSONB,JSONB,TEXT,TEXT,BOOLEAN) TO authenticated;

-- Backfill physical identity and missing room drawings from existing data, preferring published metadata.
DO $$ DECLARE r JSONB; BEGIN
  FOR r IN SELECT payload FROM (
    SELECT DISTINCT ON (o.branch_id,o.floor_id,lower(trim(o.code))) to_jsonb(o) AS payload
    FROM public.indoor_map_objects o JOIN public.indoor_map_versions v ON v.id=o.map_version_id
    WHERE o.object_type IN ('room','doctor_office','lab','ultrasound','xray','reception','payment','pharmacy') AND trim(o.code)<>''
    ORDER BY o.branch_id,o.floor_id,lower(trim(o.code)),(v.status='published') DESC,v.updated_at DESC,o.id
  ) rooms LOOP PERFORM public.app_sync_branch_room(r); END LOOP;
END $$;

-- Old versions cannot claim rooms are closed merely because their drawing ids changed.
CREATE OR REPLACE FUNCTION public.app_verify_location_qr(p_token TEXT, p_expected_branch_id TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_token TEXT := trim(coalesce(p_token, ''));
  q public.location_qr_codes;
  br public.branches;
  bld public.indoor_buildings;
  fl public.indoor_floors;
  pub_ver public.indoor_map_versions;
  room_obj public.indoor_map_objects; original_room public.indoor_map_objects;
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
    SELECT * INTO bld FROM public.indoor_buildings WHERE id = q.building_id AND branch_id=q.branch_id AND is_active = TRUE AND coalesce(status,'active')='active';
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id); END IF;
  END IF;
  IF q.floor_id IS NOT NULL THEN
    SELECT * INTO fl FROM public.indoor_floors WHERE id = q.floor_id AND branch_id=q.branch_id AND (q.building_id IS NULL OR building_id=q.building_id) AND is_active = TRUE AND coalesce(status,'active')='active';
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id); END IF;
  END IF;

  resolved_node_id := q.node_id;

  IF pub_ver.id IS NOT NULL AND (q.room_object_id IS NOT NULL OR q.room_code <> '') THEN
    SELECT * INTO original_room FROM public.indoor_map_objects WHERE id=q.room_object_id AND branch_id=q.branch_id LIMIT 1;
    SELECT * INTO room_obj FROM public.indoor_map_objects o WHERE o.map_version_id=pub_ver.id AND o.branch_id=q.branch_id
      AND (o.id=q.room_object_id OR (original_room.id IS NOT NULL AND o.floor_id=original_room.floor_id AND o.building_id=original_room.building_id
        AND o.metadata->>'physical_object_key'=original_room.metadata->>'physical_object_key')) LIMIT 1;
    IF NOT FOUND AND q.room_code<>'' THEN
      SELECT count(*) INTO v_matches FROM public.indoor_map_objects o WHERE o.map_version_id=pub_ver.id
        AND (q.building_id IS NULL OR o.building_id=q.building_id) AND (q.floor_id IS NULL OR o.floor_id=q.floor_id)
        AND lower(trim(o.code))=lower(trim(q.room_code));
      IF v_matches=1 THEN SELECT * INTO room_obj FROM public.indoor_map_objects o WHERE o.map_version_id=pub_ver.id
        AND (q.building_id IS NULL OR o.building_id=q.building_id) AND (q.floor_id IS NULL OR o.floor_id=q.floor_id)
        AND lower(trim(o.code))=lower(trim(q.room_code)); END IF;
    END IF;
    IF room_obj.id IS NULL AND original_room.id IS NOT NULL THEN room_obj:=original_room; END IF;
    IF room_obj.id IS NULL THEN RETURN jsonb_build_object('ok',false,'errorCode','ROOM_NOT_MAPPED','qrBranchId',q.branch_id); END IF;
    IF NOT room_obj.is_active OR NOT room_obj.is_visible OR room_obj.is_restricted OR coalesce((room_obj.metadata->>'catalog_deleted')::boolean,false) THEN
      RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id);
    END IF;
    resolved_node_id:=CASE WHEN room_obj.map_version_id=pub_ver.id THEN room_obj.entry_node_id ELSE NULL END;
    SELECT * INTO bld FROM public.indoor_buildings WHERE id=room_obj.building_id AND branch_id=q.branch_id AND is_active AND coalesce(status,'active')='active';
    SELECT * INTO fl FROM public.indoor_floors WHERE id=room_obj.floor_id AND building_id=bld.id AND branch_id=q.branch_id AND is_active AND coalesce(status,'active')='active';
    IF bld.id IS NULL OR fl.id IS NULL THEN RETURN jsonb_build_object('ok',false,'errorCode','ROOM_CLOSED','qrBranchId',q.branch_id); END IF;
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


  IF q.qr_type IN ('indoor_location','room','reception','doctor_room') AND resolved_node_id IS NULL AND room_obj.id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'errorCode','ROOM_NOT_MAPPED','qrBranchId',q.branch_id);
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


REVOKE ALL ON FUNCTION public.app_verify_location_qr(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_verify_location_qr(TEXT,TEXT) TO authenticated;

DO $$ DECLARE tbl TEXT; BEGIN
  IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY['indoor_map_versions','indoor_buildings','indoor_floors','indoor_map_objects','indoor_nav_nodes','indoor_nav_edges','indoor_qr_locations','doctor_location_assignments'] LOOP
      IF NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=tbl) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',tbl);
      END IF;
    END LOOP;
  END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
