/**
 * Validation for admin forms (web: DoctorForm, PatientForm, SpecialtyDrawer, Accounts).
 * Returns field → error code; the UI maps codes to Vietnamese text.
 */
import { isEmail } from '@/core/domain/profile-rules';
import type { DoctorInput, Gender, PatientRecordInput } from '@/core/domain/types';
import { clinicDate, parseVNDate } from '@/core/utils/format';

const PHONE = /^0\d{9}$/;

/** "300.000" / "300 000" / "300000" → 300000; NaN when not a whole number. */
export function parseMoney(value: string): number {
  const digits = value.replace(/[.\s,₫]/g, '');
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

export type FormError =
  | 'EMAIL'
  | 'NAME'
  | 'PHONE'
  | 'PHONE_REQUIRED'
  | 'SPECIALTY'
  | 'BRANCH'
  | 'BUILDING'
  | 'FLOOR'
  | 'ROOM'
  | 'YEARS'
  | 'FEE'
  | 'DOB'
  | 'SPECIALTY_NAME';

export interface DoctorDraft {
  email: string;
  full_name: string;
  phone: string;
  specialty_id: string;
  branch_id: string;
  building_id: string;
  floor_id: string;
  room_object_id: string;
  room: string;
  years: string;
  fee: string;
  bio: string;
  is_active: boolean;
}

export function validateDoctorDraft(d: DoctorDraft): Partial<Record<keyof DoctorDraft, FormError>> {
  const e: Partial<Record<keyof DoctorDraft, FormError>> = {};
  if (!isEmail(d.email.trim())) e.email = 'EMAIL';
  if (d.full_name.trim().length < 2 || d.full_name.trim().length > 100) e.full_name = 'NAME';
  if (d.phone.trim() && !PHONE.test(d.phone.trim())) e.phone = 'PHONE';
  if (!d.specialty_id) e.specialty_id = 'SPECIALTY';
  if (!d.branch_id) e.branch_id = 'BRANCH';
  if (!d.building_id) e.building_id = 'BUILDING';
  if (!d.floor_id) e.floor_id = 'FLOOR';
  if (!d.room_object_id || !d.room.trim()) e.room = 'ROOM';
  if (!/^\d+$/.test(d.years.trim()) || Number(d.years) > 60) e.years = 'YEARS';
  const fee = parseMoney(d.fee);
  if (!Number.isSafeInteger(fee) || fee < 1000 || fee > 999999999999) e.fee = 'FEE';
  return e;
}

export const toDoctorInput = (d: DoctorDraft): DoctorInput => ({
  email: d.email.trim(),
  full_name: d.full_name.trim(),
  phone: d.phone.trim(),
  specialty_id: d.specialty_id,
  branch_id: d.branch_id || undefined,
  building_id: d.building_id || null,
  floor_id: d.floor_id || null,
  room_object_id: d.room_object_id || null,
  room: d.room.trim(),
  years_experience: Number(d.years),
  consultation_fee: parseMoney(d.fee),
  bio: d.bio.trim(),
  is_active: d.is_active,
});

export interface PatientDraft {
  full_name: string;
  email: string;
  phone: string;
  gender: Gender | '';
  /** dd/mm/yyyy text. */
  dob: string;
  address: string;
}

export function validatePatientDraft(d: PatientDraft, now: Date = new Date()): Partial<Record<keyof PatientDraft, FormError>> {
  const e: Partial<Record<keyof PatientDraft, FormError>> = {};
  if (d.full_name.trim().length < 2) e.full_name = 'NAME';
  if (d.email.trim() && !isEmail(d.email.trim())) e.email = 'EMAIL';
  if (!PHONE.test(d.phone.trim())) e.phone = 'PHONE_REQUIRED';
  const dob = parseVNDate(d.dob);
  if (dob === null || (dob && (dob > clinicDate(now) || dob < '1900-01-01'))) e.dob = 'DOB';
  return e;
}

export const toPatientInput = (d: PatientDraft): PatientRecordInput => ({
  full_name: d.full_name.trim(),
  email: d.email.trim(),
  phone: d.phone.trim(),
  gender: d.gender,
  date_of_birth: parseVNDate(d.dob) || '',
  address: d.address.trim(),
});
