-- Migration 002: Centralized Clinic Location Management, Versioning & Audit History
-- Safe, idempotent PostgreSQL / Supabase migration preserving all existing tables and data.

BEGIN;

-- ============================================================================
-- 1. EXTEND PUBLIC.BRANCHES WITH AREA METADATA & VERSIONING
-- ============================================================================
ALTER TABLE IF EXISTS public.branches
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS district TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS location_version INTEGER NOT NULL DEFAULT 1 CHECK (location_version >= 1),
  ADD COLUMN IF NOT EXISTS updated_by TEXT;

CREATE INDEX IF NOT EXISTS idx_branches_city_district ON public.branches (city, district);
CREATE INDEX IF NOT EXISTS idx_branches_updated_at ON public.branches (updated_at DESC);

-- ============================================================================
-- 2. IMMUTABLE BRANCH LOCATION CHANGE HISTORY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.branch_location_history (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  changed_by TEXT NOT NULL,
  changed_by_name TEXT NOT NULL DEFAULT '',
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  old_address TEXT NOT NULL DEFAULT '',
  new_address TEXT NOT NULL,
  old_city TEXT NOT NULL DEFAULT '',
  new_city TEXT NOT NULL DEFAULT '',
  old_district TEXT NOT NULL DEFAULT '',
  new_district TEXT NOT NULL DEFAULT '',
  old_latitude DOUBLE PRECISION,
  old_longitude DOUBLE PRECISION,
  new_latitude DOUBLE PRECISION NOT NULL CHECK (new_latitude BETWEEN -90 AND 90),
  new_longitude DOUBLE PRECISION NOT NULL CHECK (new_longitude BETWEEN -180 AND 180),
  old_version INTEGER NOT NULL DEFAULT 0,
  new_version INTEGER NOT NULL CHECK (new_version >= 1),
  reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_branch_location_history_branch
  ON public.branch_location_history (branch_id, changed_at DESC);

-- ============================================================================
-- 3. ROW LEVEL SECURITY (ADMIN-ONLY WRITE, ROLE-SCOPED READ)
-- ============================================================================
ALTER TABLE IF EXISTS public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.branch_location_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'branches' AND policyname = 'branches_select_active_or_admin'
  ) THEN
    CREATE POLICY branches_select_active_or_admin ON public.branches
      FOR SELECT
      USING (
        is_active = TRUE
        OR EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()::text AND p.role = 'admin'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'branches' AND policyname = 'branches_admin_write'
  ) THEN
    CREATE POLICY branches_admin_write ON public.branches
      FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()::text AND p.role = 'admin'
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()::text AND p.role = 'admin'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'branch_location_history' AND policyname = 'branch_location_history_admin_only'
  ) THEN
    CREATE POLICY branch_location_history_admin_only ON public.branch_location_history
      FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()::text AND p.role = 'admin'
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()::text AND p.role = 'admin'
        )
      );
  END IF;
END $$;

-- ============================================================================
-- 4. ENABLE SUPABASE REALTIME FOR BRANCH LOCATION UPDATES
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'branches'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.branches;
    END IF;
  END IF;
END $$;

COMMIT;
