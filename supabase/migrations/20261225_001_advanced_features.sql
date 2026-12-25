-- Migration 001: Advanced Features Schema for ClinicCare
-- Safe, idempotent PostgreSQL / Supabase migration preserving all existing tables and data.
-- Covers:
--   1. Offline-First & Background Sync (idempotency_keys, checkin_qr_tokens)
--   2. Doctor Absence & Bulk Reschedule (branches, doctor_absences, slot lock, reschedule_batches, audit_logs, notifications)
--   3. Branch Map, GPS & Routing (branches coordinates, hours, phone, active flag)
--   4. Medication Reminder & Follow-up (prescriptions, prescription_items, medication_reminders, medication_dose_logs, follow_ups)
--   5. No-Show Analytics & Risk Management (payments, no_show_policies, patient_risk_flags, patient_risk_flag_history)

BEGIN;

-- ============================================================================
-- 1. BRANCHES (Feature 1, 2, 3, 5)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.branches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  phone TEXT NOT NULL DEFAULT '',
  emergency_phone TEXT NOT NULL DEFAULT '',
  operating_hours TEXT NOT NULL DEFAULT '07:30 - 17:00 (Thứ 2 - Thứ 7)',
  contact_email TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_branches_active ON public.branches (is_active);

-- Link doctors & time_slots to branches (nullable for backward compatibility with existing rows)
ALTER TABLE IF EXISTS public.doctors
  ADD COLUMN IF NOT EXISTS branch_id TEXT REFERENCES public.branches(id) ON UPDATE CASCADE;

ALTER TABLE IF EXISTS public.time_slots
  ADD COLUMN IF NOT EXISTS branch_id TEXT REFERENCES public.branches(id) ON UPDATE CASCADE,
  ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS locked_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS absence_id TEXT;

CREATE INDEX IF NOT EXISTS idx_doctors_branch ON public.doctors (branch_id);
CREATE INDEX IF NOT EXISTS idx_time_slots_doctor_date ON public.time_slots (doctor_id, slot_date, is_booked, is_locked);

-- ============================================================================
-- 2. IDEMPOTENCY & CHECK-IN QR (Feature 1)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  resource_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_idempotency_user ON public.idempotency_keys (user_id, created_at DESC);

ALTER TABLE IF EXISTS public.appointments
  ADD COLUMN IF NOT EXISTS checkin_qr_token TEXT,
  ADD COLUMN IF NOT EXISTS checkin_qr_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS branch_id TEXT REFERENCES public.branches(id) ON UPDATE CASCADE,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'deposit_paid', 'paid', 'refunded')),
  ADD COLUMN IF NOT EXISTS needs_manual_reschedule BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS patient_reselect_required BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS follow_up_of_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_qr_token ON public.appointments (checkin_qr_token) WHERE checkin_qr_token IS NOT NULL;

-- ============================================================================
-- 3. DOCTOR ABSENCE & BULK RESCHEDULE (Feature 2)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.doctor_absences (
  id TEXT PRIMARY KEY,
  doctor_id TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES public.branches(id),
  absence_date DATE NOT NULL,
  session TEXT NOT NULL CHECK (session IN ('full_day', 'morning', 'afternoon')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reopened')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reopened_by TEXT,
  reopened_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_doctor_absence_active
  ON public.doctor_absences (doctor_id, absence_date, session)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_doctor_absences_lookup ON public.doctor_absences (doctor_id, absence_date);

CREATE TABLE IF NOT EXISTS public.reschedule_batches (
  id TEXT PRIMARY KEY,
  absence_id TEXT NOT NULL REFERENCES public.doctor_absences(id) ON DELETE RESTRICT,
  executed_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  total_count INTEGER NOT NULL DEFAULT 0,
  succeeded_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reschedule_batch_items (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES public.reschedule_batches(id) ON DELETE CASCADE,
  appointment_id TEXT NOT NULL,
  strategy TEXT NOT NULL CHECK (strategy IN ('reassign_doctor', 'change_slot', 'notify_patient_reselect', 'manual_handling')),
  before_doctor_id TEXT NOT NULL,
  before_slot_id TEXT NOT NULL,
  after_doctor_id TEXT,
  after_slot_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed', 'skipped')),
  error_code TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reschedule_items_batch ON public.reschedule_batch_items (batch_id, status);

-- ============================================================================
-- 4. PRESCRIPTIONS, MEDICATION REMINDERS & FOLLOW-UPS (Feature 4)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.prescriptions (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL,
  diagnosis TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revised', 'cancelled')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prescriptions_patient ON public.prescriptions (patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.prescription_items (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  medication_name TEXT NOT NULL,
  strength TEXT NOT NULL DEFAULT '',
  dosage TEXT NOT NULL,
  times_per_day INTEGER NOT NULL CHECK (times_per_day BETWEEN 1 AND 6),
  intake_times JSONB NOT NULL DEFAULT '[]'::jsonb,
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  instructions TEXT NOT NULL DEFAULT '',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_prescription_items_rx ON public.prescription_items (prescription_id);

CREATE TABLE IF NOT EXISTS public.medication_reminders (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES public.prescriptions(id) ON DELETE RESTRICT,
  prescription_item_id TEXT NOT NULL REFERENCES public.prescription_items(id) ON DELETE RESTRICT,
  patient_id TEXT NOT NULL,
  medication_name TEXT NOT NULL,
  dosage TEXT NOT NULL,
  scheduled_date DATE NOT NULL,
  scheduled_time TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'taken', 'missed', 'paused', 'cancelled')),
  taken_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_med_reminder_slot UNIQUE (prescription_item_id, scheduled_date, scheduled_time)
);

CREATE INDEX IF NOT EXISTS idx_med_reminders_patient_date ON public.medication_reminders (patient_id, scheduled_date, status);

CREATE TABLE IF NOT EXISTS public.follow_ups (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL,
  specialty_id TEXT NOT NULL,
  recommended_date DATE NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'booked', 'dismissed', 'cancelled')),
  booked_appointment_id TEXT,
  reminder_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_patient ON public.follow_ups (patient_id, status, recommended_date);

-- ============================================================================
-- 5. PAYMENTS, NO-SHOW RISK & AUDIT / NOTIFICATIONS (Feature 5 + Cross-cutting)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payments (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  refunded_amount INTEGER NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  payment_type TEXT NOT NULL DEFAULT 'consultation' CHECK (payment_type IN ('deposit', 'consultation')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  method TEXT NOT NULL DEFAULT 'card',
  idempotency_key TEXT UNIQUE,
  paid_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_appointment ON public.payments (appointment_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_created ON public.payments (created_at DESC);

CREATE TABLE IF NOT EXISTS public.no_show_policies (
  id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  no_show_threshold_count INTEGER NOT NULL DEFAULT 2 CHECK (no_show_threshold_count >= 1),
  no_show_threshold_rate DOUBLE PRECISION NOT NULL DEFAULT 0.25 CHECK (no_show_threshold_rate BETWEEN 0 AND 1),
  deposit_amount_vnd INTEGER NOT NULL DEFAULT 100000 CHECK (deposit_amount_vnd >= 0),
  deposit_percent INTEGER NOT NULL DEFAULT 30 CHECK (deposit_percent BETWEEN 0 AND 100),
  excuse_valid_cancellations BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.patient_risk_flags (
  patient_id TEXT PRIMARY KEY,
  require_deposit BOOLEAN NOT NULL DEFAULT FALSE,
  reason TEXT NOT NULL DEFAULT '',
  flagged_by TEXT NOT NULL,
  flagged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.patient_risk_flag_history (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('flagged', 'unflagged')),
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'push', 'local', 'sync')),
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  deep_link TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT UNIQUE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_data JSONB,
  after_data JSONB,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs (actor_id, created_at DESC);

COMMIT;
