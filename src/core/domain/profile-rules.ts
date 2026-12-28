/** Validation rules for profile and auth forms (ported from lib/profile.ts + AuthForm). Returns error codes only. */
import { clinicDate } from '../utils/format';
import type { PersonalInput } from './types';

export type ProfileFieldError =
  | 'NAME_LENGTH'
  | 'PHONE_FORMAT'
  | 'DOB_INVALID'
  | 'GENDER_INVALID'
  | 'ADDRESS_LENGTH';

export function validateProfile(input: PersonalInput, now: Date = new Date()) {
  const errors: Partial<Record<keyof PersonalInput, ProfileFieldError>> = {};
  const name = input.full_name.trim();
  if (name.length < 2 || name.length > 100) errors.full_name = 'NAME_LENGTH';
  if (input.phone && !/^0\d{9}$/.test(input.phone.trim())) errors.phone = 'PHONE_FORMAT';
  const dob = input.date_of_birth;
  if (dob) {
    const parsedDob = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00Z`) : null;
    const validCal = !!parsedDob && !Number.isNaN(parsedDob.getTime()) && parsedDob.toISOString().slice(0, 10) === dob;
    if (!validCal || dob < '1900-01-01' || dob > clinicDate(now)) {
      errors.date_of_birth = 'DOB_INVALID';
    }
  }
  if (!['', 'male', 'female', 'other'].includes(input.gender)) errors.gender = 'GENDER_INVALID';
  if (input.address.length > 500) errors.address = 'ADDRESS_LENGTH';
  return errors;
}

/** Phone number as typed or pasted → the 10-digit form used here: "+84 912 345 678" → "0912345678". */
export function normalizePhone(text: string): string {
  const digits = text.replace(/\D/g, '');
  const abroad = /^\s*\+84/.test(text) || /^0084/.test(digits) || (digits.length > 10 && digits.startsWith('84'));
  const local = abroad ? '0' + digits.replace(/^(00)?84/, '').replace(/^0/, '') : digits;
  return local.slice(0, 10);
}

export interface RegisterInput {
  fullName: string;
  phone: string;
  email: string;
  password: string;
  confirmPassword: string;
  agree: boolean;
}

export type RegisterFieldError =
  | 'NAME_LENGTH'
  | 'PHONE_REQUIRED_FORMAT'
  | 'EMAIL_FORMAT'
  | 'PASSWORD_LENGTH'
  | 'PASSWORD_MISMATCH'
  | 'AGREE_REQUIRED';

/** Same rules as the web register form: name 2–100, phone 0xxxxxxxxx, password ≥ 12 chars. */
export function validateRegister(input: RegisterInput) {
  const errors: Partial<Record<keyof RegisterInput, RegisterFieldError>> = {};
  const name = input.fullName.trim();
  if (name.length < 2 || name.length > 100) errors.fullName = 'NAME_LENGTH';
  if (!/^0\d{9}$/.test(input.phone)) errors.phone = 'PHONE_REQUIRED_FORMAT';
  if (!isEmail(input.email)) errors.email = 'EMAIL_FORMAT';
  if (!isPasswordLength(input.password)) errors.password = 'PASSWORD_LENGTH';
  if (input.confirmPassword !== input.password) errors.confirmPassword = 'PASSWORD_MISMATCH';
  if (!input.agree) errors.agree = 'AGREE_REQUIRED';
  return errors;
}

export interface NewPasswordInput {
  password: string;
  confirmPassword: string;
  /** Only when changing a known password; left out after "forgot password". */
  currentPassword?: string;
}

export type NewPasswordFieldError = 'PASSWORD_LENGTH' | 'PASSWORD_MISMATCH' | 'PASSWORD_SAME' | 'CURRENT_REQUIRED';

export function validateNewPassword(input: NewPasswordInput) {
  const errors: Partial<Record<keyof NewPasswordInput, NewPasswordFieldError>> = {};
  if (input.currentPassword === '') errors.currentPassword = 'CURRENT_REQUIRED';
  if (!isPasswordLength(input.password)) errors.password = 'PASSWORD_LENGTH';
  else if (input.password === input.currentPassword) errors.password = 'PASSWORD_SAME';
  if (input.confirmPassword !== input.password) errors.confirmPassword = 'PASSWORD_MISMATCH';
  return errors;
}

const isPasswordLength = (password: string) => password.length >= 12 && password.length <= 128;

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
