-- Reconcile the legacy lifecycle flag and enforce consistent future writes.
BEGIN;
-- Restore the exact active building requested by the operator, retaining its existing floors and drawings.
UPDATE public.indoor_buildings SET is_active=TRUE,updated_at=now()
WHERE id='bld-c379db55-cab1-4c78-af82-216dabc2da6d'
  AND branch_id='b-981e1245-0406-486c-b81f-1d74eb07d1e7' AND code='A' AND status='active';
-- Legacy inactive floors must remain inactive; never revive deleted or archived structure.
UPDATE public.indoor_buildings SET status='inactive',updated_at=now() WHERE status='active' AND NOT is_active;
UPDATE public.indoor_floors SET status='inactive',updated_at=now() WHERE status='active' AND NOT is_active;
UPDATE public.indoor_buildings SET is_active=FALSE,updated_at=now() WHERE status<>'active' AND is_active;
UPDATE public.indoor_floors SET is_active=FALSE,updated_at=now() WHERE status<>'active' AND is_active;

CREATE OR REPLACE FUNCTION public.app_sync_indoor_structure_status()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status IS NULL THEN NEW.status:=CASE WHEN NEW.is_active THEN 'active' ELSE 'inactive' END;
    ELSIF NEW.status='active' AND NOT NEW.is_active THEN NEW.status:='inactive'; END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.is_active:=(NEW.status='active');
  ELSIF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.status:=CASE WHEN NEW.is_active THEN 'active' WHEN OLD.status='active' THEN 'inactive' ELSE OLD.status END;
  END IF;
  NEW.is_active:=(NEW.status='active');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.app_sync_indoor_structure_status() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS indoor_building_sync_status ON public.indoor_buildings;
CREATE TRIGGER indoor_building_sync_status BEFORE INSERT OR UPDATE ON public.indoor_buildings
  FOR EACH ROW EXECUTE FUNCTION public.app_sync_indoor_structure_status();
DROP TRIGGER IF EXISTS indoor_floor_sync_status ON public.indoor_floors;
CREATE TRIGGER indoor_floor_sync_status BEFORE INSERT OR UPDATE ON public.indoor_floors
  FOR EACH ROW EXECUTE FUNCTION public.app_sync_indoor_structure_status();
ALTER TABLE public.indoor_buildings DROP CONSTRAINT IF EXISTS indoor_buildings_consistent_status;
ALTER TABLE public.indoor_buildings ADD CONSTRAINT indoor_buildings_consistent_status CHECK (is_active=(status='active'));
ALTER TABLE public.indoor_floors DROP CONSTRAINT IF EXISTS indoor_floors_consistent_status;
ALTER TABLE public.indoor_floors ADD CONSTRAINT indoor_floors_consistent_status CHECK (is_active=(status='active'));
COMMIT;
