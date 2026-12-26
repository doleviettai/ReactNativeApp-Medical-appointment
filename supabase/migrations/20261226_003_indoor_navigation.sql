-- Migration 003: Hospital Indoor Navigation System (2D/3D Floor Plans, Navigation Graph, Versioning, QR Locations)
-- Safe, idempotent PostgreSQL / Supabase migration preserving all existing tables and data.

BEGIN;

-- ============================================================================
-- 1. BUILDINGS & FLOORS (Branch -> Building -> Floor)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.indoor_buildings (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  zone_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, code)
);

CREATE INDEX IF NOT EXISTS idx_indoor_buildings_branch
  ON public.indoor_buildings (branch_id, sort_order);

CREATE TABLE IF NOT EXISTS public.indoor_floors (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  building_id TEXT NOT NULL REFERENCES public.indoor_buildings(id) ON DELETE RESTRICT,
  floor_number INTEGER NOT NULL,
  name TEXT NOT NULL,
  width_meters DOUBLE PRECISION NOT NULL CHECK (width_meters > 0),
  height_meters DOUBLE PRECISION NOT NULL CHECK (height_meters > 0),
  reference_image_uri TEXT NOT NULL DEFAULT '',
  reference_image_opacity DOUBLE PRECISION NOT NULL DEFAULT 0.45 CHECK (reference_image_opacity BETWEEN 0 AND 1),
  reference_scale DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (reference_scale > 0),
  sort_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_indoor_floors_building
  ON public.indoor_floors (branch_id, building_id, floor_number);

-- ============================================================================
-- 2. MAP VERSIONS (Draft / Published / Archived lifecycle)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.indoor_map_versions (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  parent_version_id TEXT REFERENCES public.indoor_map_versions(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL,
  published_by TEXT,
  published_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_indoor_map_versions_branch_status
  ON public.indoor_map_versions (branch_id, status, version_number DESC);

-- ============================================================================
-- 3. MAP OBJECTS (Rooms, Walls, Corridors, Elevators, Stairs, Amenities, Restricted Areas)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.indoor_map_objects (
  id TEXT PRIMARY KEY,
  map_version_id TEXT NOT NULL REFERENCES public.indoor_map_versions(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  building_id TEXT NOT NULL REFERENCES public.indoor_buildings(id) ON DELETE RESTRICT,
  floor_id TEXT NOT NULL REFERENCES public.indoor_floors(id) ON DELETE RESTRICT,
  object_type TEXT NOT NULL,
  x DOUBLE PRECISION NOT NULL CHECK (x >= 0),
  y DOUBLE PRECISION NOT NULL CHECK (y >= 0),
  width DOUBLE PRECISION NOT NULL CHECK (width > 0),
  height DOUBLE PRECISION NOT NULL CHECK (height > 0),
  code TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  specialty_id TEXT REFERENCES public.specialties(id) ON DELETE SET NULL,
  doctor_ids TEXT[] NOT NULL DEFAULT '{}',
  service_tags TEXT[] NOT NULL DEFAULT '{}',
  description TEXT NOT NULL DEFAULT '',
  is_walkable BOOLEAN NOT NULL DEFAULT FALSE,
  is_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  entry_node_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_indoor_objects_version_floor
  ON public.indoor_map_objects (map_version_id, floor_id);
CREATE INDEX IF NOT EXISTS idx_indoor_objects_search
  ON public.indoor_map_objects (branch_id, code, name, department);

-- ============================================================================
-- 4. NAVIGATION GRAPH (Nodes & Edges)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.indoor_nav_nodes (
  id TEXT PRIMARY KEY,
  map_version_id TEXT NOT NULL REFERENCES public.indoor_map_versions(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  building_id TEXT NOT NULL REFERENCES public.indoor_buildings(id) ON DELETE RESTRICT,
  floor_id TEXT NOT NULL REFERENCES public.indoor_floors(id) ON DELETE RESTRICT,
  x DOUBLE PRECISION NOT NULL CHECK (x >= 0),
  y DOUBLE PRECISION NOT NULL CHECK (y >= 0),
  node_type TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  room_id TEXT REFERENCES public.indoor_map_objects(id) ON DELETE SET NULL,
  connector_group_id TEXT,
  is_public_start BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_indoor_nav_nodes_version_floor
  ON public.indoor_nav_nodes (map_version_id, floor_id);

CREATE TABLE IF NOT EXISTS public.indoor_nav_edges (
  id TEXT PRIMARY KEY,
  map_version_id TEXT NOT NULL REFERENCES public.indoor_map_versions(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  from_node_id TEXT NOT NULL REFERENCES public.indoor_nav_nodes(id) ON DELETE CASCADE,
  to_node_id TEXT NOT NULL REFERENCES public.indoor_nav_nodes(id) ON DELETE CASCADE,
  distance_meters DOUBLE PRECISION NOT NULL CHECK (distance_meters > 0),
  edge_type TEXT NOT NULL,
  is_bidirectional BOOLEAN NOT NULL DEFAULT TRUE,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  closed_reason TEXT NOT NULL DEFAULT '',
  wheelchair_accessible BOOLEAN NOT NULL DEFAULT TRUE,
  is_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  restriction_note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_indoor_nav_edges_version
  ON public.indoor_nav_edges (map_version_id, is_open);

-- ============================================================================
-- 5. QR LOCATIONS & CHANGE HISTORY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.indoor_qr_locations (
  id TEXT NOT NULL,
  map_version_id TEXT NOT NULL REFERENCES public.indoor_map_versions(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  building_id TEXT NOT NULL REFERENCES public.indoor_buildings(id) ON DELETE RESTRICT,
  floor_id TEXT NOT NULL REFERENCES public.indoor_floors(id) ON DELETE RESTRICT,
  node_id TEXT NOT NULL REFERENCES public.indoor_nav_nodes(id) ON DELETE CASCADE,
  qr_code TEXT NOT NULL,
  label TEXT NOT NULL,
  location_hint TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, map_version_id)
);

CREATE INDEX IF NOT EXISTS idx_indoor_qr_lookup
  ON public.indoor_qr_locations (qr_code, map_version_id);

CREATE TABLE IF NOT EXISTS public.indoor_map_change_history (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  map_version_id TEXT REFERENCES public.indoor_map_versions(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_indoor_history_branch
  ON public.indoor_map_change_history (branch_id, created_at DESC);

-- ============================================================================
-- 6. ROW LEVEL SECURITY (Admin-only write; Patients & Doctors read PUBLISHED only)
-- ============================================================================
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
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_map_versions' AND policyname = 'indoor_versions_read_published_or_admin'
  ) THEN
    CREATE POLICY indoor_versions_read_published_or_admin ON public.indoor_map_versions
      FOR SELECT
      USING (
        status = 'published'
        OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()::text AND p.role = 'admin')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'indoor_map_versions' AND policyname = 'indoor_versions_admin_write'
  ) THEN
    CREATE POLICY indoor_versions_admin_write ON public.indoor_map_versions
      FOR ALL
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()::text AND p.role = 'admin'))
      WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()::text AND p.role = 'admin'));
  END IF;
END $$;

COMMIT;
