"""Validate migrations 013/014 on an isolated local PostgreSQL cluster (no live credentials)."""
from pathlib import Path
import json, os, subprocess, tempfile

ROOT=Path(__file__).resolve().parents[1]
ARTIFACT=ROOT/'.expo/agent-cli/scoped-management-audit'
DATA=Path(tempfile.mkdtemp(prefix='medical-scoped-audit-'))
BIN=Path(os.environ.get('PG_BIN','C:/Program Files/PostgreSQL/18/bin'))
FLAGS=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0
ARTIFACT.mkdir(parents=True,exist_ok=True)

def run(args,**kwargs):
    result=subprocess.run([str(x) for x in args],cwd=ROOT,creationflags=FLAGS,timeout=40,**kwargs)
    if result.returncode:
        if result.stderr: print(result.stderr.decode('utf-8',errors='replace'))
        raise RuntimeError('Command failed: '+str(args[0]))
    return result

def sql(text):
    result=run([BIN/'psql.exe','-X','-w','-h','127.0.0.1','-p','55440','-U','scope_audit','-d','postgres','-v','ON_ERROR_STOP=1'],input=text.encode('utf-8'),stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    return result.stdout.decode('utf-8',errors='replace')

def function(file,name):
    source=(ROOT/file).read_text(encoding='utf-8')
    start=source.index('CREATE OR REPLACE FUNCTION public.'+name+'(')
    return source[start:source.index('END $$;',start)+len('END $$;')]

started=False
try:
    with (ARTIFACT/'pg-control.log').open('ab') as log:
        if not (DATA/'PG_VERSION').exists(): run([BIN/'initdb.exe','-D',DATA,'--username=scope_audit','--auth=trust','--encoding=UTF8','--locale=C'],stdout=log,stderr=log)
        run([BIN/'pg_ctl.exe','-D',DATA,'-l',DATA/'pg-server.log','-o','-h 127.0.0.1 -p 55440','-t','20','-w','start'],stdout=log,stderr=log)
        started=True
    bootstrap="""
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE SQL AS $$ SELECT '00000000-0000-0000-0000-000000000001'::uuid $$;
CREATE TABLE public.profiles(id UUID PRIMARY KEY);
CREATE TABLE public.doctors(id UUID PRIMARY KEY);
CREATE TABLE public.branches(id TEXT PRIMARY KEY);
CREATE TABLE public.indoor_buildings(id TEXT PRIMARY KEY,branch_id TEXT,code TEXT,name TEXT,status TEXT NOT NULL DEFAULT 'active',is_active BOOLEAN NOT NULL DEFAULT TRUE,updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE public.indoor_floors(id TEXT PRIMARY KEY,building_id TEXT,status TEXT NOT NULL DEFAULT 'active',is_active BOOLEAN NOT NULL DEFAULT TRUE,updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE public.indoor_map_versions(id TEXT PRIMARY KEY);
CREATE FUNCTION public.app_fail(code TEXT) RETURNS VOID LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '%',code; END $$;
CREATE FUNCTION public.app_require_admin() RETURNS VOID LANGUAGE plpgsql AS $$ BEGIN IF current_setting('app.test_role',true) IS DISTINCT FROM 'admin' THEN PERFORM public.app_fail('FORBIDDEN'); END IF; END $$;
CREATE FUNCTION public.app_audit(TEXT,TEXT,TEXT,TEXT,JSONB,JSONB,TEXT) RETURNS VOID LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
INSERT INTO public.profiles VALUES(auth.uid());
INSERT INTO public.branches VALUES('b1'),('b-981e1245-0406-486c-b81f-1d74eb07d1e7');
INSERT INTO public.indoor_buildings(id,branch_id,code,name,status,is_active) VALUES('bld-c379db55-cab1-4c78-af82-216dabc2da6d','b-981e1245-0406-486c-b81f-1d74eb07d1e7','A','Khoa ngoai','active',FALSE),('deleted','b1','B','Deleted','deleted',FALSE);
INSERT INTO public.indoor_floors(id,building_id,status,is_active) VALUES('legacy-inactive','bld-c379db55-cab1-4c78-af82-216dabc2da6d','active',FALSE);
"""
    old=(ROOT/'supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql').read_text(encoding='utf-8')
    for table in ['location_qr_codes','location_qr_history']:
        start=old.index('CREATE TABLE IF NOT EXISTS public.'+table+' (')
        bootstrap+=old[start:old.index(');',start)+2]+'\n'
    bootstrap+="""
CREATE FUNCTION public.app_log_qr_history(qid TEXT,bid TEXT,act TEXT,actor TEXT,why TEXT) RETURNS VOID LANGUAGE SQL AS $$ INSERT INTO public.location_qr_history(qr_id,branch_id,action,actor_role,reason) VALUES(qid,bid,act,actor,why) $$;
"""
    bootstrap+=function('supabase/migrations/20261231_011_indoor_editor_doctor_atomic_and_qr_fix.sql','app_admin_replace_location_qr')
    bootstrap+=function('supabase/migrations/20261231_010_rbac_grants_qr_and_version_lifecycle_fix.sql','app_admin_reactivate_location_qr')
    sql(bootstrap)
    migrations=[ROOT/'supabase/migrations/20261231_013_scoped_qr_management.sql',ROOT/'supabase/migrations/20261231_014_indoor_structure_status_consistency.sql']
    for _ in range(2):
        for migration in migrations: sql(migration.read_text(encoding='utf-8'))
    checks="""
SET app.test_role='admin';
DO $$ DECLARE successor public.location_qr_codes; msg TEXT; BEGIN
  INSERT INTO public.location_qr_codes(id,token,qr_type,branch_id,label,status,created_by_role) VALUES('old','CCQR:v1:test-sticker-token','branch','b1','Sticker','revoked','admin');
  successor:=public.app_admin_replace_location_qr('old','Reissue');
  IF successor.status<>'active' OR successor.version<>2 THEN RAISE EXCEPTION 'Replacement invalid'; END IF;
  PERFORM public.app_admin_delete_location_qr('old','Remove predecessor');
  IF NOT EXISTS(SELECT 1 FROM public.location_qr_codes WHERE id=successor.id AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Successor affected'; END IF;
  PERFORM public.app_admin_delete_location_qr(successor.id,'Remove sticker');
  PERFORM public.app_admin_delete_location_qr(successor.id,'Repeat removal');
  IF (SELECT count(*) FROM public.location_qr_history WHERE qr_id=successor.id AND action='deleted')<>1 THEN RAISE EXCEPTION 'Deletion history invalid'; END IF;
  BEGIN PERFORM public.app_admin_reactivate_location_qr(successor.id); RAISE EXCEPTION 'Revived deleted sticker'; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT; IF msg<>'ACTION_NOT_ALLOWED' THEN RAISE; END IF; END;
  BEGIN PERFORM public.app_admin_replace_location_qr(successor.id); RAISE EXCEPTION 'Replaced deleted sticker'; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT; IF msg<>'ACTION_NOT_ALLOWED' THEN RAISE; END IF; END;
  IF NOT EXISTS(SELECT 1 FROM public.indoor_buildings WHERE code='A' AND status='active' AND is_active) THEN RAISE EXCEPTION 'Building A hidden'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.indoor_floors WHERE id='legacy-inactive' AND status='inactive' AND NOT is_active) THEN RAISE EXCEPTION 'Inactive floor revived'; END IF;
  IF EXISTS(SELECT 1 FROM public.indoor_buildings WHERE id='deleted' AND is_active) THEN RAISE EXCEPTION 'Deleted building revived'; END IF;
  UPDATE public.indoor_buildings SET is_active=FALSE WHERE code='A';
  IF EXISTS(SELECT 1 FROM public.indoor_buildings WHERE code='A' AND status<>'inactive') THEN RAISE EXCEPTION 'Boolean toggle inconsistent'; END IF;
  UPDATE public.indoor_buildings SET status='active' WHERE code='A';
  IF EXISTS(SELECT 1 FROM public.indoor_buildings WHERE code='A' AND NOT is_active) THEN RAISE EXCEPTION 'Status toggle inconsistent'; END IF;
  INSERT INTO public.indoor_floors(id,building_id,is_active) VALUES('new-inactive','deleted',FALSE);
  IF EXISTS(SELECT 1 FROM public.indoor_floors WHERE id='new-inactive' AND status<>'inactive') THEN RAISE EXCEPTION 'Insert inconsistent'; END IF;
  IF has_function_privilege('authenticated','public.app_admin_replace_location_qr_retained(text,text)','EXECUTE') OR has_function_privilege('anon','public.app_admin_delete_location_qr(text,text)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected helper grant'; END IF;
END $$;
SET app.test_role='patient';
DO $$ DECLARE msg TEXT; BEGIN
  BEGIN PERFORM public.app_admin_delete_location_qr('old'); RAISE EXCEPTION 'Patient deleted QR'; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT; IF msg<>'FORBIDDEN' THEN RAISE; END IF; END;
END $$;
"""
    sql(checks)
    result={'ok':True,'checks':['013/014 apply and reapply','replace retains active successor','delete retains history and is idempotent','removed stickers cannot revive or reissue','helper privileges and patient denial','restore A while preserving inactive floors/deleted buildings','lifecycle trigger insert and both update directions']}
    (ARTIFACT/'sql-results.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    print(json.dumps(result))
except Exception as error:
    if isinstance(error,RuntimeError):
        print(str(error))
    raise
finally:
    if started:
        with (ARTIFACT/'pg-control.log').open('ab') as log: run([BIN/'pg_ctl.exe','-D',DATA,'-m','fast','-w','stop'],stdout=log,stderr=log)
