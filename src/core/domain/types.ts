/**
 * Domain types mirroring the Supabase tables of the original ClinicCare web app
 * (profiles, specialties, doctors, time_slots, appointments).
 */

export type Role = 'admin' | 'doctor' | 'patient';
export type Gender = 'male' | 'female' | 'other';
export type AppointmentStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  role: Role;
  /** `YYYY-MM-DD` or ''. */
  date_of_birth: string;
  gender: Gender | '';
  address: string;
  avatar_url: string;
  created_at: string;
  updated_at: string;
}

export interface Specialty {
  id: string;
  name: string;
  description: string;
  created_at: string;
}

export interface Doctor {
  id: string;
  profile_id: string;
  specialty_id: string;
  branch_id?: string;
  building_id?: string | null;
  floor_id?: string | null;
  room_object_id?: string | null;
  bio: string;
  room: string;
  years_experience: number;
  consultation_fee: number;
  is_active: boolean;
  created_at: string;
}

export interface DoctorLocationAssignment {
  id: string;
  doctor_id: string;
  branch_id: string;
  building_id: string;
  floor_id: string;
  room_object_id: string;
  room_code: string;
  room_name: string;
  schedule_note: string;
  effective_from: string | null;
  effective_to: string | null;
  is_primary: boolean;
  status: 'active' | 'inactive' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface TimeSlot {
  id: string;
  doctor_id: string;
  branch_id?: string;
  /** `YYYY-MM-DD` (clinic time). */
  slot_date: string;
  /** `HH:mm:ss`. */
  start_time: string;
  end_time: string;
  is_booked: boolean;
  is_locked?: boolean;
  locked_reason?: string;
  absence_id?: string | null;
}

/** Waiting-room priority. `emergency` goes first, then the groups given priority by law. */
export type PriorityLevel = 'normal' | 'priority' | 'emergency';
export type PriorityReason = 'child' | 'elderly' | 'pregnant' | 'disability' | 'merit';

export type AppointmentPaymentStatus = 'unpaid' | 'deposit_paid' | 'paid' | 'refunded';

export interface Appointment {
  id: string;
  patient_id: string;
  doctor_id: string;
  slot_id: string;
  branch_id?: string;
  status: AppointmentStatus;
  reason: string;
  doctor_note: string;
  cancel_reason: string;
  checked_in_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  checkin_qr_token?: string;
  checkin_qr_expires_at?: string | null;
  payment_status?: AppointmentPaymentStatus;
  needs_manual_reschedule?: boolean;
  patient_reselect_required?: boolean;
  follow_up_of_id?: string | null;
  priority?: PriorityLevel;
  priority_reason?: PriorityReason | '';
  /** The patient's turn, fixed at check-in (see queue-rules). */
  queue_at?: string | null;
  /** Set when the doctor paused the examination to wait for results; kept after it resumes. */
  awaiting_results_at?: string | null;
  awaiting_results_note?: string;
  /** Times the patient moved this appointment less than 24 h before it. */
  late_reschedule_count?: number;
  /** Consultation fee locked when the appointment was booked. */
  fee_vnd?: number | null;
  /** When the fee (or deposit) money was sent; decides the 15-minute grace of prepaid patients. */
  fee_paid_at?: string | null;
  /** Prepaid booking still waiting for money: the slot is held until this time. */
  hold_expires_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** Doctor joined with profile + specialty (what list/detail screens render). */
export interface DoctorCard {
  doctor: Doctor;
  profile: Profile;
  specialty: Specialty | null;
}

/** Appointment joined with everything a card/detail screen needs. */
export interface AppointmentView {
  appointment: Appointment;
  slot: TimeSlot;
  doctor: DoctorCard;
  patient: Profile;
}

export interface SpecialtyWithCount extends Specialty {
  doctorCount: number;
}

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
}

export type DoctorAction = 'confirm' | 'check_in' | 'start' | 'await_results' | 'complete' | 'cancel' | 'no_show' | 'save_note';

/** Audit trail entry (web: appointment_events table, written by triggers/RPCs). */
export type EventAction = 'created' | DoctorAction | 'reschedule' | 'resume' | 'priority';

export interface AppointmentEvent {
  id: string;
  appointment_id: string;
  patient_id: string;
  doctor_id: string;
  action: EventAction;
  actor_role: Role;
  reason: string;
  old_slot_id: string | null;
  new_slot_id: string | null;
  created_at: string;
}

/** A slot to be created (`HH:mm:ss` times). */
export type SlotDraft = Pick<TimeSlot, 'slot_date' | 'start_time' | 'end_time'>;

/** Admin: create/edit a doctor (profile part + professional part + structured location). */
export interface DoctorInput {
  email: string;
  full_name: string;
  phone: string;
  specialty_id: string;
  branch_id?: string;
  building_id?: string | null;
  floor_id?: string | null;
  room_object_id?: string | null;
  location_schedule_note?: string;
  room: string;
  years_experience: number;
  consultation_fee: number;
  bio: string;
  is_active: boolean;
}

/** Admin: walk-in patient record (email optional). */
export type PatientRecordInput = Pick<Profile, 'full_name' | 'email' | 'phone' | 'gender' | 'date_of_birth' | 'address'>;

/** Doctor-editable professional info. */
export type ProfessionalInput = Pick<Doctor, 'bio' | 'room' | 'consultation_fee'> & {
  building_id?: string; floor_id?: string; room_object_id?: string;
};

export type PersonalInput = Pick<Profile, 'full_name' | 'phone' | 'date_of_birth' | 'gender' | 'address'>;

// ============================================================================
// Feature 1–5 Advanced Domain Types
// ============================================================================

export type EntityLifecycleStatus = 'draft' | 'active' | 'inactive' | 'archived' | 'deleted';

export type BranchSuspendAppointmentAction = 'keep' | 'transfer' | 'notify' | 'cancel';

export interface BranchDependencies {
  buildings: number;
  floors: number;
  rooms: number;
  doctors: number;
  appointments: number;
  futureAppointments: number;
  prescriptions: number;
  qrs: number;
  publishedMaps: number;
  canHardDelete: boolean;
  canSoftDelete: boolean;
}

export interface Branch {
  id: string;
  code?: string;
  name: string;
  address: string;
  country?: string;
  city: string;
  district: string;
  description?: string;
  avatar_url?: string;
  latitude: number | null;
  longitude: number | null;
  phone: string;
  emergency_phone: string;
  operating_hours: string;
  contact_email: string;
  status?: EntityLifecycleStatus;
  is_active: boolean;
  archived_at?: string | null;
  deleted_at?: string | null;
  /** Monotonically increasing version bumped on every location/branch update to prevent stale cache overwrites. */
  location_version: number;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export type GpsDistanceUnit = 'km' | 'm';
export type GpsVisibilityPolicy = 'always_show' | 'active_only' | 'on_request';
export type GpsRoutingProfile = 'driving' | 'walking' | 'cycling';

export interface GpsSettings {
  id: string;
  distance_unit: GpsDistanceUnit;
  search_radius_km: number;
  accuracy_threshold_meters: number;
  update_interval_seconds: number;
  visibility_policy: GpsVisibilityPolicy;
  routing_profile: GpsRoutingProfile;
  updated_by: string | null;
  updated_at: string;
}

export type LocationQrType =
  | 'branch'
  | 'building'
  | 'floor'
  | 'indoor_location'
  | 'reception'
  | 'room'
  | 'doctor_room';

export type LocationQrStatus = 'active' | 'revoked' | 'replaced' | 'expired';

export interface LocationQrCode {
  id: string;
  token: string;
  qr_type: LocationQrType;
  version: number;
  branch_id: string;
  building_id: string | null;
  floor_id: string | null;
  room_object_id: string | null;
  room_code: string;
  node_id: string | null;
  map_version_id: string | null;
  doctor_id: string | null;
  label: string;
  location_hint: string;
  status: LocationQrStatus;
  replaced_by_id: string | null;
  deleted_at?: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string;
  created_by: string | null;
  created_by_role: 'admin' | 'doctor';
  created_at: string;
  updated_at: string;
}

export interface LocationQrHistory {
  id: string;
  qr_id: string;
  branch_id: string;
  action: 'created' | 'updated' | 'revoked' | 'replaced' | 'reactivated' | 'auto_revoked_room_changed' | 'deleted';
  actor_id: string | null;
  actor_role: string;
  actor_name: string;
  reason: string;
  created_at: string;
}

export type LocationQrVerifyErrorCode =
  | 'INVALID_QR_FORMAT'
  | 'QR_NOT_FOUND'
  | 'QR_EXPIRED'
  | 'QR_REVOKED'
  | 'QR_REPLACED'
  | 'WRONG_BRANCH'
  | 'ROOM_CLOSED'
  | 'ROOM_NOT_MAPPED'
  | 'MAP_UNPUBLISHED';

export interface VerifiedQrLocationInfo {
  branchId: string;
  branchName: string;
  branchAddress: string;
  buildingId: string | null;
  buildingName: string;
  floorId: string | null;
  floorName: string;
  roomObjectId: string | null;
  roomCode: string;
  roomName: string;
  nodeId: string | null;
  mapVersionId: string | null;
}

export interface VerifiedQrDoctorInfo {
  id: string;
  fullName: string;
  avatarUrl: string;
  specialtyName: string;
  roomCode: string;
  yearsExperience: number;
}

export type VerifiedLocationQrResult =
  | {
      ok: true;
      qr: {
        id: string;
        qrType: LocationQrType;
        version: number;
        label: string;
        locationHint: string;
      };
      location: VerifiedQrLocationInfo;
      doctor: VerifiedQrDoctorInfo | null;
    }
  | {
      ok: false;
      errorCode: LocationQrVerifyErrorCode;
      qrBranchId?: string;
    };

export interface BranchLocationHistory {
  id: string;
  branch_id: string;
  branch_name: string;
  changed_by: string;
  changed_by_name: string;
  changed_at: string;
  old_address: string;
  new_address: string;
  old_city: string;
  new_city: string;
  old_district: string;
  new_district: string;
  old_latitude: number | null;
  old_longitude: number | null;
  new_latitude: number;
  new_longitude: number;
  old_version: number;
  new_version: number;
  reason: string;
}

// ---------- Feature 2: Doctor Absence & Bulk Reschedule ----------

export type AbsenceSession = 'full_day' | 'morning' | 'afternoon';

export interface DoctorAbsence {
  id: string;
  doctor_id: string;
  branch_id: string;
  /** `YYYY-MM-DD`. */
  absence_date: string;
  session: AbsenceSession;
  reason: string;
  status: 'active' | 'reopened';
  created_by: string;
  created_at: string;
  reopened_by: string | null;
  reopened_at: string | null;
}

export type AffectedCategory =
  | 'pending'
  | 'confirmed'
  | 'paid'
  | 'checked_in'
  | 'ongoing'
  | 'completed'
  | 'cancelled';

export type RescheduleStrategy =
  | 'reassign_doctor'
  | 'change_slot'
  | 'notify_patient_reselect'
  | 'manual_handling';

export interface RescheduleBatchItem {
  id: string;
  batch_id: string;
  appointment_id: string;
  strategy: RescheduleStrategy;
  before_doctor_id: string;
  before_slot_id: string;
  after_doctor_id: string | null;
  after_slot_id: string | null;
  status: 'pending' | 'succeeded' | 'failed' | 'skipped';
  error_code: string | null;
  updated_at: string;
}

export interface RescheduleBatch {
  id: string;
  absence_id: string;
  executed_by: string;
  reason: string;
  total_count: number;
  succeeded_count: number;
  failed_count: number;
  created_at: string;
  items: RescheduleBatchItem[];
}

export interface SubstituteDoctorSuggestion {
  doctor: DoctorCard;
  branchId: string;
  sameSpecialty: boolean;
  sameBranch: boolean;
  availableSlots: TimeSlot[];
  score: number;
}

// ---------- Feature 4: Prescriptions, Medication Reminders & Follow-ups ----------

export type PrescriptionStatus = 'active' | 'revised' | 'cancelled';

export interface PrescriptionItem {
  id: string;
  prescription_id: string;
  medication_name: string;
  strength: string;
  dosage: string;
  times_per_day: number;
  /** Exact `HH:mm` schedule prescribed by doctor (e.g. `['08:00', '12:00', '20:00']`). Empty = doctor did not specify schedule. */
  intake_times: string[];
  duration_days: number;
  instructions: string;
  /** `YYYY-MM-DD`. */
  start_date: string;
  /** `YYYY-MM-DD`. */
  end_date: string;
}

export interface Prescription {
  id: string;
  appointment_id: string;
  patient_id: string;
  doctor_id: string;
  diagnosis: string;
  instructions: string;
  status: PrescriptionStatus;
  version: number;
  items: PrescriptionItem[];
  created_at: string;
  updated_at: string;
}

export type MedicationReminderStatus = 'pending' | 'taken' | 'missed' | 'paused' | 'cancelled';

export interface MedicationReminder {
  id: string;
  prescription_id: string;
  prescription_item_id: string;
  patient_id: string;
  medication_name: string;
  dosage: string;
  /** `YYYY-MM-DD`. */
  scheduled_date: string;
  /** `HH:mm`. */
  scheduled_time: string;
  timezone: string;
  status: MedicationReminderStatus;
  taken_at: string | null;
  paused_at: string | null;
  updated_at: string;
}

export type FollowUpStatus = 'pending' | 'booked' | 'dismissed' | 'cancelled';

export interface FollowUp {
  id: string;
  appointment_id: string;
  patient_id: string;
  doctor_id: string;
  specialty_id: string;
  /** `YYYY-MM-DD`. */
  recommended_date: string;
  /** 3 days before recommended_date (`YYYY-MM-DD`). */
  reminder_date: string;
  reason: string;
  status: FollowUpStatus;
  booked_appointment_id: string | null;
  created_at: string;
  updated_at: string;
}

// ---------- Feature 5: Payments & No-Show Risk Management ----------

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type PaymentType = 'deposit' | 'consultation' | 'service';
export type PaymentMethod = 'card' | 'bank_transfer' | 'cash' | 'ewallet';
export type RefundReason = 'patient_cancelled' | 'clinic_cancelled' | 'late_payment' | 'service_not_done' | 'overpaid' | 'other';
/** How the patient wants to pay when booking. `deposit` only when the no-show policy requires it. */
export type PayChoice = 'later' | 'full' | 'deposit';

/** One amount to collect. `pending` + `reported_at` = the patient says the transfer was made, staff must check. */
export interface Payment {
  id: string;
  appointment_id: string;
  patient_id: string;
  amount: number;
  refunded_amount: number;
  payment_type: PaymentType;
  status: PaymentStatus;
  method: PaymentMethod;
  idempotency_key: string;
  paid_at: string | null;
  refunded_at: string | null;
  reported_at?: string | null;
  /** Money the clinic still has to give back. */
  refund_due?: number;
  refund_reason?: RefundReason | '';
  /** Bank account typed by the patient for the refund. */
  refund_account?: string;
  created_at: string;
}

/** Price list entry (ultrasound, blood test, …). */
export interface MedicalService {
  id: string;
  name: string;
  description: string;
  price: number;
  is_active: boolean;
}

export type ServiceOrderStatus = 'proposed' | 'accepted' | 'declined' | 'done' | 'cancelled';

/** A service the doctor ordered during the visit; name and price are fixed at that moment. */
export interface ServiceOrder {
  id: string;
  appointment_id: string;
  patient_id: string;
  doctor_id: string;
  service_id: string;
  name: string;
  price: number;
  status: ServiceOrderStatus;
  payment_id: string | null;
  paid_at: string | null;
  /** Who answered for the patient (staff may do it for people without a phone). */
  decided_by: string | null;
  decided_at: string | null;
  done_at: string | null;
  created_at: string;
}

/** Bank account that receives transfers. An empty account number switches online payment off. */
export interface BankAccount {
  bank_bin: string;
  bank_name: string;
  account_number: string;
  account_name: string;
}

export interface PaymentSettings extends BankAccount {
  /** Patients are told that the app confirms transfers by itself (SePay reports them). */
  auto_confirm: boolean;
  /** Last signed message from SePay for this account; null = never connected. */
  gateway_last_at: string | null;
  /** That message was pretend money from SePay's test mode, which confirms real bookings all the same. */
  gateway_test: boolean;
}

/** Why money that arrived could not be matched to a charge ('' = matched). */
export type BankReviewReason = 'no_code' | 'not_found' | 'wrong_amount' | 'already_paid' | 'other_account';

/** Money that arrived in the clinic's bank account, reported by SePay. Administrators only. */
export interface BankTransaction {
  id: string;
  /** `sepay_test`: a pretend transaction from SePay's test mode. */
  provider: 'sepay' | 'sepay_test';
  provider_tx_id: string;
  bank_name: string;
  account_number: string;
  reference_code: string;
  content: string;
  amount: number;
  transacted_at: string;
  payment_id: string | null;
  status: 'matched' | 'review' | 'dismissed';
  reason: BankReviewReason | '';
  note: string;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface NoShowPolicy {
  id: string;
  enabled: boolean;
  no_show_threshold_count: number;
  /** Ratio in [0, 1], e.g. 0.25 = 25%. */
  no_show_threshold_rate: number;
  deposit_amount_vnd: number;
  deposit_percent: number;
  excuse_valid_cancellations: boolean;
  updated_by: string;
  updated_at: string;
}

export interface PatientRiskFlag {
  patient_id: string;
  require_deposit: boolean;
  reason: string;
  flagged_by: string;
  flagged_at: string;
  updated_at: string;
}

export interface PatientRiskFlagHistory {
  id: string;
  patient_id: string;
  action: 'flagged' | 'unflagged';
  reason: string;
  actor_id: string;
  created_at: string;
}

// ---------- Cross-cutting: Notifications & Audit Logs ----------

export type NotificationChannel = 'in_app' | 'push' | 'local' | 'sync';

export type NotificationCategory =
  | 'doctor_absence'
  | 'appointment_booked'
  | 'appointment_cancelled'
  | 'prescription'
  | 'emergency_arrival'
  | 'appointment_rescheduled'
  | 'reselect_required'
  | 'appointment_confirmed'
  | 'travel_reminder'
  | 'medication_reminder'
  | 'doctor_room_changed'
  | 'follow_up_reminder'
  | 'no_show_policy'
  | 'payment'
  | 'service_order'
  | 'sync_status';

export interface AppNotification {
  id: string;
  user_id: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  title: string;
  body: string;
  /** Expo Router path, e.g. `/client/appointments` or `/admin/appointment/1001`. */
  deep_link: string;
  dedupe_key: string;
  read_at: string | null;
  created_at: string;
}

export type AuditAction =
  | 'lock_doctor_schedule'
  | 'reopen_doctor_schedule'
  | 'reassign_doctor'
  | 'change_slot'
  | 'cancel_appointment'
  | 'create_prescription'
  | 'update_prescription'
  | 'cancel_prescription'
  | 'create_medication_reminder'
  | 'cancel_medication_reminder'
  | 'flag_patient_no_show'
  | 'unflag_patient_no_show'
  | 'update_no_show_policy'
  | 'create_follow_up'
  | 'update_branch'
  | 'set_branch_status'
  | 'delete_branch'
  | 'set_building_status'
  | 'delete_building'
  | 'set_floor_status'
  | 'delete_floor'
  | 'clone_floor'
  | 'receive_payment'
  | 'reject_transfer'
  | 'dismiss_bank_transaction'
  | 'refund_payment'
  | 'save_service'
  | 'update_payment_settings'
  | 'publish_indoor_map'
  | 'unpublish_indoor_map'
  | 'delete_indoor_map_version'
  | 'rollback_indoor_map'
  | 'update_indoor_edge_status'
  | 'update_gps_settings'
  | 'delete_location_qr'
  | 'create_location_qr'
  | 'update_location_qr'
  | 'revoke_location_qr'
  | 'replace_location_qr'
  | 'reactivate_location_qr'
  | 'update_doctor_location'
  | 'delete_doctor_location';

export interface AuditLog {
  id: string;
  actor_id: string;
  actor_role: Role;
  action: AuditAction;
  entity_type: string;
  entity_id: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  reason: string;
  created_at: string;
}

// ---------- Feature 1: Offline-First & Background Sync ----------

export type SyncItemStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export type SyncMutationType =
  | 'book_appointment'
  | 'cancel_appointment'
  | 'medication_mark_taken'
  | 'medication_mark_missed'
  | 'medication_pause';

export interface SyncQueueItem {
  id: string;
  user_id: string;
  idempotency_key: string;
  type: SyncMutationType;
  payload: Record<string, unknown>;
  status: SyncItemStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  error_kind: 'network' | 'business' | null;
  created_at: string;
  updated_at: string;
}

export interface OfflinePatientBundle {
  userId: string;
  syncedAt: string;
  upcomingAppointments: AppointmentView[];
  branches: Branch[];
  latestPrescriptions: Prescription[];
  reminders: MedicationReminder[];
  followUps: FollowUp[];
  emergencyContacts: { branchName: string; phone: string; emergencyPhone: string; address: string }[];
}

export interface OfflineDoctorBundle {
  userId: string;
  doctorId: string;
  syncedAt: string;
  todayDate: string;
  todayAppointments: AppointmentView[];
  todaySlots: TimeSlot[];
  branch: Branch | null;
}
