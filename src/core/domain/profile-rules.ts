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
  if (dob && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob < '1900-01-01' || dob > clinicDate(now))) {
    errors.date_of_birth = 'DOB_INVALID';
  }
  if (!['', 'male', 'female', 'other'].includes(input.gender)) errors.gender = 'GENDER_INVALID';
  if (input.address.length > 500) errors.address = 'ADDRESS_LENGTH';
  return errors;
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
  if (input.password.length < 12 || input.password.length > 128) errors.password = 'PASSWORD_LENGTH';
  if (input.confirmPassword !== input.password) errors.confirmPassword = 'PASSWORD_MISMATCH';
  if (!input.agree) errors.agree = 'AGREE_REQUIRED';
  return errors;
}

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
