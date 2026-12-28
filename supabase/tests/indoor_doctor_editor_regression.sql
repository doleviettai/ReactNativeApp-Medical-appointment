-- Real PostgreSQL integration tests. All fixtures and test-only triggers roll back.
-- Run on an isolated database with setup 01/02 and migrations 001-011 applied.
BEGIN;
SET LOCAL client_min_messages=warning;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('00000000-0000-0000-0000-000000000001','map-admin@example.invalid','{"full_name":"Audit admin"}'),
 ('00000000-0000-0000-0000-000000000002','map-doctor@example.invalid','{"full_name":"Audit doctor"}'),
 ('00000000-0000-0000-0000-000000000003','map-patient@example.invalid','{"full_name":"Audit patient"}');
UPDATE public.profiles SET role='admin' WHERE id='00000000-0000-0000-0000-000000000001';
INSERT INTO public.specialties(name) VALUES ('Indoor audit specialty');
INSERT INTO public.branches(id,code,name,address,latitude,longitude,status,is_active) VALUES ('audit-branch','AUDIT','Audit branch','Audit address',16.05,108.2,'active',true);
INSERT INTO public.indoor_buildings(id,branch_id,code,name,status,is_active) VALUES ('audit-building','audit-branch','A','Audit building','active',true);
INSERT INTO public.indoor_floors(id,branch_id,building_id,code,floor_number,name,width_meters,height_meters,status,is_active) VALUES ('audit-floor','audit-branch','audit-building','F1',1,'Audit floor',40,24,'active',true);
CREATE TEMP TABLE audit_context(key text PRIMARY KEY,value text);
GRANT SELECT,INSERT,UPDATE ON audit_context TO authenticated;
-- Force an assignment failure AFTER the profile update to test transaction rollback.
CREATE FUNCTION public.audit_assignment_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF current_setting('audit.fail_assignment',true)='on' THEN RAISE EXCEPTION 'AUDIT_ASSIGNMENT_FAILURE'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER audit_assignment_failure BEFORE INSERT OR UPDATE ON public.doctor_location_assignments FOR EACH ROW EXECUTE FUNCTION public.audit_assignment_failure();
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claims','{"aal":"aal1"}',true);
DO $$
DECLARE version_id text; v_doctor_id uuid; specialty_id bigint; objects jsonb; nodes jsonb; edges jsonb;
  q1 public.location_qr_codes; q2 public.location_qr_codes; replacement public.location_qr_codes;
  input jsonb; result jsonb; updated_version text; clone_id text; clone_room text; before_time timestamptz;
BEGIN
  version_id:=public.app_admin_create_indoor_draft('audit-branch','Audit map','',NULL,true);
  -- Incomplete drafts are persisted without pretending they are publishable.
  PERFORM public.app_admin_save_indoor_draft(version_id,NULL,'[]','[]','[]',NULL,NULL,true);
  IF NOT EXISTS(SELECT 1 FROM public.indoor_map_versions WHERE id=version_id AND status='saved') THEN RAISE EXCEPTION 'draft save failed'; END IF;
  objects:=jsonb_build_array(
    jsonb_build_object('id','audit-room-a','building_id','audit-building','floor_id','audit-floor','object_type','room','x',0,'y',0,'width',5,'height',5,'code','A','name','Room A','entry_node_id','audit-door-a'),
    jsonb_build_object('id','audit-room-b','building_id','audit-building','floor_id','audit-floor','object_type','room','x',10,'y',0,'width',5,'height',5,'code','B','name','Room B','entry_node_id','audit-door-b'));
  nodes:=jsonb_build_array(
    jsonb_build_object('id','audit-entrance','building_id','audit-building','floor_id','audit-floor','x',0,'y',8,'node_type','entrance','label','Entrance','is_public_start',true),
    jsonb_build_object('id','audit-door-a','building_id','audit-building','floor_id','audit-floor','x',2.5,'y',6,'node_type','room_door','label','Door A','room_id','audit-room-a'),
    jsonb_build_object('id','audit-door-b','building_id','audit-building','floor_id','audit-floor','x',12.5,'y',6,'node_type','room_door','label','Door B','room_id','audit-room-b'));
  edges:=jsonb_build_array(
    jsonb_build_object('id','audit-edge-a','from_node_id','audit-entrance','to_node_id','audit-door-a','distance_meters',4,'edge_type','walk'),
    jsonb_build_object('id','audit-edge-b','from_node_id','audit-door-a','to_node_id','audit-door-b','distance_meters',10,'edge_type','walk'));
  PERFORM public.app_admin_save_indoor_draft(version_id,NULL,objects,nodes,edges,NULL,NULL,true);
  IF NOT EXISTS(SELECT 1 FROM public.indoor_nav_nodes WHERE id='audit-door-a' AND room_id='audit-room-a') THEN RAISE EXCEPTION 'new room FK/save ordering failed'; END IF;
  PERFORM public.app_admin_publish_indoor_map(version_id,NULL);
  SELECT id INTO specialty_id FROM public.specialties WHERE name='Indoor audit specialty';
  input:=jsonb_build_object('profile_id','00000000-0000-0000-0000-000000000002','email','map-doctor@example.invalid',
    'full_name','Audit doctor','phone','0901234567','specialty_id',specialty_id,'branch_id','audit-branch','building_id','audit-building',
    'floor_id','audit-floor','room_object_id','audit-room-a','room','A','years_experience',5,'consultation_fee',200000,'bio','','is_active',true);
  v_doctor_id:=public.app_admin_save_doctor_with_location(input,NULL);
  IF NOT EXISTS(SELECT 1 FROM public.doctors WHERE id=v_doctor_id AND room_object_id='audit-room-a' AND room='A') THEN RAISE EXCEPTION 'atomic create room failed'; END IF;
  -- Same room may have independent labels and physical stickers: replace A must keep B active.
  q1:=public.app_admin_create_location_qr(jsonb_build_object('qr_type','room','branch_id','audit-branch','building_id','audit-building','floor_id','audit-floor','room_object_id','audit-room-a','room_code','A','node_id','audit-door-a','map_version_id',version_id,'label','Sticker A'));
  q2:=public.app_admin_create_location_qr(jsonb_build_object('qr_type','room','branch_id','audit-branch','building_id','audit-building','floor_id','audit-floor','room_object_id','audit-room-a','room_code','A','node_id','audit-door-a','map_version_id',version_id,'label','Sticker B'));
  replacement:=public.app_admin_replace_location_qr(q1.id,'Replace A only');
  IF NOT EXISTS(SELECT 1 FROM public.location_qr_codes WHERE id=q2.id AND status='active' AND token=q2.token) THEN RAISE EXCEPTION 'unselected QR changed'; END IF;
  IF (public.app_verify_location_qr(q1.token,NULL)->>'errorCode')<>'QR_REPLACED' THEN RAISE EXCEPTION 'old token accepted'; END IF;
  IF (public.app_verify_location_qr(replacement.token,NULL)->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'replacement not persisted'; END IF;
  BEGIN PERFORM public.app_admin_replace_location_qr(q1.id,'Double click'); RAISE EXCEPTION 'repeated replacement allowed';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'ACTION_NOT_ALLOWED' THEN RAISE; END IF; END;
  input:=input||jsonb_build_object('room_object_id','audit-room-b','room','B','full_name','Doctor in B');
  PERFORM public.app_admin_save_doctor_with_location(input,v_doctor_id);
  IF NOT EXISTS(SELECT 1 FROM public.doctors WHERE id=v_doctor_id AND room='B' AND room_object_id='audit-room-b') THEN RAISE EXCEPTION 'room move did not persist'; END IF;
  IF (SELECT count(*) FROM public.doctor_location_assignments WHERE doctor_id=v_doctor_id AND is_primary AND status='active')<>1 THEN RAISE EXCEPTION 'duplicate primary assignment'; END IF;
  PERFORM set_config('audit.fail_assignment','on',true);
  BEGIN PERFORM public.app_admin_save_doctor_with_location(input||jsonb_build_object('full_name','Must roll back','room_object_id','audit-room-a','room','A'),v_doctor_id); RAISE EXCEPTION 'forced assignment failure ignored';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'AUDIT_ASSIGNMENT_FAILURE' THEN RAISE; END IF; END;
  PERFORM set_config('audit.fail_assignment','off',true);
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id='00000000-0000-0000-0000-000000000002' AND full_name='Doctor in B') THEN RAISE EXCEPTION 'profile did not roll back'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.doctors WHERE id=v_doctor_id AND room='B') THEN RAISE EXCEPTION 'room did not roll back'; END IF;
  -- Save official drawing incrementally; preserve doctor links, node room_id and active QR.
  objects:=jsonb_set(objects,'{0,name}','"Renamed A"');
  PERFORM public.app_admin_save_indoor_draft(version_id,NULL,objects,nodes,edges,NULL,NULL,true);
  IF NOT EXISTS(SELECT 1 FROM public.indoor_map_versions WHERE id=version_id AND status='published') THEN RAISE EXCEPTION 'official map became draft'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.indoor_nav_nodes WHERE id='audit-door-a' AND room_id='audit-room-a') THEN RAISE EXCEPTION 'surviving room link lost'; END IF;
  IF (public.app_verify_location_qr(q2.token,NULL)->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'surviving QR lost after save'; END IF;
  -- Add and delete a real room + doorway + edge on the official version.
  objects:=objects||jsonb_build_array(jsonb_build_object('id','audit-endoscopy','building_id','audit-building','floor_id','audit-floor','object_type','lab','x',20,'y',0,'width',5,'height',5,'code','NS','name','Endoscopy','entry_node_id','audit-endoscopy-door'));
  nodes:=nodes||jsonb_build_array(jsonb_build_object('id','audit-endoscopy-door','building_id','audit-building','floor_id','audit-floor','x',22.5,'y',6,'node_type','room_door','label','Endoscopy door','room_id','audit-endoscopy'));
  edges:=edges||jsonb_build_array(jsonb_build_object('id','audit-endoscopy-edge','from_node_id','audit-door-b','to_node_id','audit-endoscopy-door','distance_meters',10,'edge_type','corridor'));
  PERFORM public.app_admin_save_indoor_draft(version_id,NULL,objects,nodes,edges,NULL,NULL,true);
  IF NOT EXISTS(SELECT 1 FROM public.indoor_map_objects WHERE id='audit-endoscopy' AND name='Endoscopy') THEN RAISE EXCEPTION 'new official room not saved'; END IF;
  SELECT jsonb_agg(o) INTO objects FROM jsonb_array_elements(objects) o WHERE o->>'id'<>'audit-endoscopy';
  SELECT jsonb_agg(n) INTO nodes FROM jsonb_array_elements(nodes) n WHERE n->>'id'<>'audit-endoscopy-door';
  SELECT jsonb_agg(e) INTO edges FROM jsonb_array_elements(edges) e WHERE e->>'id'<>'audit-endoscopy-edge';
  PERFORM public.app_admin_save_indoor_draft(version_id,NULL,objects,nodes,edges,NULL,NULL,true);
  IF EXISTS(SELECT 1 FROM public.indoor_map_objects WHERE id='audit-endoscopy') THEN RAISE EXCEPTION 'deleted official room still stored'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.indoor_map_objects WHERE id='audit-room-b' AND v_doctor_id=ANY(doctor_ids)) THEN RAISE EXCEPTION 'doctor map link lost after official save'; END IF;
  -- Expand the real drawing surface; reject a shrink that would cut through rooms.
  PERFORM public.app_admin_save_indoor_floor(jsonb_build_object('id','audit-floor','branch_id','audit-branch','building_id','audit-building','floor_number',1,'name','Audit floor','code','F1','width_meters',80,'height_meters',60));
  BEGIN PERFORM public.app_admin_save_indoor_floor(jsonb_build_object('id','audit-floor','branch_id','audit-branch','building_id','audit-building','floor_number',1,'name','Audit floor','code','F1','width_meters',5,'height_meters',5)); RAISE EXCEPTION 'unsafe shrink allowed';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'VALIDATION' THEN RAISE; END IF; END;
  SELECT updated_at INTO before_time FROM public.indoor_map_versions WHERE id=version_id;
  BEGIN PERFORM public.app_admin_save_indoor_draft(version_id,before_time-interval '1 second',objects,nodes,edges,NULL,NULL,true); RAISE EXCEPTION 'stale write allowed';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'CONFLICT' THEN RAISE; END IF; END;
  PERFORM public.app_admin_create_location_qr(jsonb_build_object('qr_type','indoor_location','branch_id','audit-branch','building_id','audit-building','floor_id','audit-floor','node_id','audit-entrance','map_version_id',version_id,'label','Entrance sticker'));
  clone_id:=public.app_admin_create_indoor_draft('audit-branch','Clone map','',version_id,false);
  IF EXISTS(SELECT 1 FROM public.indoor_nav_nodes n WHERE n.map_version_id=clone_id AND n.room_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.indoor_map_objects o WHERE o.id=n.room_id AND o.map_version_id=clone_id)) THEN RAISE EXCEPTION 'clone room references old version'; END IF;
  PERFORM public.app_admin_publish_indoor_map(clone_id,NULL);
  SELECT room_object_id INTO clone_room FROM public.doctors WHERE id=v_doctor_id;
  IF NOT EXISTS(SELECT 1 FROM public.indoor_map_objects WHERE id=clone_room AND map_version_id=clone_id AND code='B') THEN RAISE EXCEPTION 'doctor not rebound after publish'; END IF;
  result:=public.app_verify_location_qr(q2.token,NULL);
  IF result->>'ok'<>'true' OR result#>>'{location,mapVersionId}'<>clone_id OR NOT EXISTS(SELECT 1 FROM public.indoor_nav_nodes WHERE id=result#>>'{location,nodeId}' AND map_version_id=clone_id) THEN RAISE EXCEPTION 'QR did not resolve on latest map: %',result; END IF;
  PERFORM public.app_admin_delete_indoor_version(version_id,'Delete archived',false);
  IF EXISTS(SELECT 1 FROM public.indoor_map_versions WHERE id=version_id) THEN RAISE EXCEPTION 'archive not deleted'; END IF;
  updated_version:=public.app_admin_create_indoor_draft('audit-branch','Delete draft','',NULL,true);
  PERFORM public.app_admin_create_location_qr(jsonb_build_object('qr_type','branch','branch_id','audit-branch','map_version_id',updated_version,'label','Delete attached sticker'));
  PERFORM public.app_admin_delete_indoor_version(updated_version,'Delete draft',true);
  IF EXISTS(SELECT 1 FROM public.indoor_map_versions WHERE id=updated_version) THEN RAISE EXCEPTION 'draft not deleted'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.location_qr_codes WHERE label='Delete attached sticker' AND status='revoked' AND map_version_id IS NULL) THEN RAISE EXCEPTION 'delete left active QR'; END IF;
  PERFORM public.app_admin_unpublish_indoor_map(clone_id,'Test unpublish');
  IF EXISTS(SELECT 1 FROM public.indoor_map_versions WHERE id=clone_id AND status='published') THEN RAISE EXCEPTION 'unpublish failed'; END IF;
  PERFORM public.app_admin_publish_indoor_map(clone_id,NULL);
  INSERT INTO audit_context VALUES ('qr_token',q2.token),('version_id',clone_id),('doctor_id',v_doctor_id::text);
END $$;
-- Doctor self-service saves room and professional fields in the same transaction.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
DO $$ DECLARE room public.indoor_map_objects; BEGIN
  SELECT * INTO room FROM public.indoor_map_objects WHERE map_version_id=(SELECT value FROM audit_context WHERE key='version_id') AND code='A';
  PERFORM public.app_doctor_save_professional_with_location(jsonb_build_object('building_id',room.building_id,'floor_id',room.floor_id,'room_object_id',room.id,'room',room.code,'bio','Doctor professional update','consultation_fee',250000));
  IF NOT EXISTS(SELECT 1 FROM public.doctors WHERE profile_id=auth.uid() AND room_object_id=room.id AND consultation_fee=250000 AND bio='Doctor professional update') THEN RAISE EXCEPTION 'doctor self-service save failed'; END IF;
  PERFORM set_config('audit.fail_assignment','on',true);
  SELECT * INTO room FROM public.indoor_map_objects WHERE map_version_id=(SELECT value FROM audit_context WHERE key='version_id') AND code='B';
  BEGIN PERFORM public.app_doctor_save_professional_with_location(jsonb_build_object('building_id',room.building_id,'floor_id',room.floor_id,'room_object_id',room.id,'room',room.code,'bio','Must roll back','consultation_fee',300000)); RAISE EXCEPTION 'doctor forced failure ignored';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'AUDIT_ASSIGNMENT_FAILURE' THEN RAISE; END IF; END;
  PERFORM set_config('audit.fail_assignment','off',true);
  IF NOT EXISTS(SELECT 1 FROM public.doctors WHERE profile_id=auth.uid() AND consultation_fee=250000 AND bio='Doctor professional update' AND public.doctors.room='A') THEN RAISE EXCEPTION 'doctor failed save was partial'; END IF;
END $$;
-- Patient role can verify the live QR but cannot mutate or read archived/draft data.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
DO $$ DECLARE result jsonb; BEGIN
  result:=public.app_verify_location_qr((SELECT value FROM audit_context WHERE key='qr_token'),'audit-branch');
  IF result->>'ok'<>'true' OR result#>>'{location,floorId}'<>'audit-floor' THEN RAISE EXCEPTION 'patient cannot verify QR: %',result; END IF;
  BEGIN PERFORM public.app_admin_create_indoor_draft('audit-branch','Unauthorized','',NULL,true); RAISE EXCEPTION 'patient can edit map';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT IN ('FORBIDDEN','Admin access required') THEN RAISE; END IF; END;
END $$;
-- Final cleanup of an unpublished official version clears doctor references too.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
DO $$ DECLARE version_id text; BEGIN
  SELECT value INTO version_id FROM audit_context WHERE key='version_id';
  PERFORM public.app_admin_unpublish_indoor_map(version_id,'Final delete check');
  PERFORM public.app_admin_delete_indoor_version(version_id,'Final delete check',true);
  IF EXISTS(SELECT 1 FROM public.doctors WHERE id=(SELECT value::uuid FROM audit_context WHERE key='doctor_id') AND room_object_id IS NOT NULL) THEN RAISE EXCEPTION 'delete left dangling doctor room'; END IF;
END $$;
SELECT 'PASS: draft save, room FK ordering, doctor create/move, transaction rollback, per-QR replacement, duplicate click, official save, floor resize, stale conflict, clone relinking, archived/draft deletion, patient verification and RBAC' AS regression_result;
ROLLBACK;
