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
  bio: string;
  room: string;
  years_experience: number;
  consultation_fee: number;
  is_active: boolean;
  created_at: string;
}

export interface TimeSlot {
  id: string;
  doctor_id: string;
  /** `YYYY-MM-DD` (clinic time). */
  slot_date: string;
  /** `HH:mm:ss`. */
  start_time: string;
  end_time: string;
  is_booked: boolean;
}

export interface Appointment {
  id: string;
  patient_id: string;
  doctor_id: string;
  slot_id: string;
  status: AppointmentStatus;
  reason: string;
  doctor_note: string;
  cancel_reason: string;
  checked_in_at: string | null;
  started_at: string | null;
  completed_at: string | null;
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

export type DoctorAction = 'confirm' | 'check_in' | 'start' | 'complete' | 'cancel' | 'no_show' | 'save_note';

/** Audit trail entry (web: appointment_events table, written by triggers/RPCs). */
export type EventAction = 'created' | DoctorAction | 'reschedule';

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

/** Admin: create/edit a doctor (profile part + professional part). */
export interface DoctorInput {
  email: string;
  full_name: string;
  phone: string;
  specialty_id: string;
  room: string;
  years_experience: number;
  consultation_fee: number;
  bio: string;
  is_active: boolean;
}

/** Admin: walk-in patient record (email optional). */
export type PatientRecordInput = Pick<Profile, 'full_name' | 'email' | 'phone' | 'gender' | 'date_of_birth' | 'address'>;

/** Doctor-editable professional info. */
export type ProfessionalInput = Pick<Doctor, 'bio' | 'room' | 'consultation_fee'>;

export type PersonalInput = Pick<Profile, 'full_name' | 'phone' | 'date_of_birth' | 'gender' | 'address'>;
