/**
 * Error codes thrown by the data layer. UI maps them to Vietnamese text
 * (see `@/shared/i18n/vi`), so core stays free of user-facing strings.
 */
export type AppErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_TAKEN'
  /** Account exists but the confirmation link was not opened yet. */
  | 'EMAIL_NOT_CONFIRMED'
  /** Registration worked; the user must open the link in the email before signing in. */
  | 'EMAIL_CONFIRMATION_SENT'
  | 'WEAK_PASSWORD'
  /** The new password equals the current one. */
  | 'SAME_PASSWORD'
  /** Password reset: wrong code, or the link/code expired or was already used. */
  | 'RESET_EXPIRED'
  /** The server could not send an email to this address. */
  | 'EMAIL_NOT_SENT'
  /** The profile photo could not be stored. */
  | 'PHOTO_FAILED'
  | 'TOO_MANY_REQUESTS'
  /** Account uses two-step verification, which this app does not support yet. */
  | 'MFA_REQUIRED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'SLOT_TAKEN'
  | 'SLOT_PAST'
  | 'SELF_OVERLAP'
  | 'STATE_CHANGED'
  | 'CONFLICT'
  | 'ACTION_NOT_ALLOWED'
  | 'ANOTHER_ONGOING'
  | 'NOTE_REQUIRED'
  | 'REASON_REQUIRED'
  | 'VALIDATION'
  /** Specialty name already used. */
  | 'NAME_TAKEN'
  /** Record still referenced (specialty has doctors, doctor has appointments, slot has history). */
  | 'IN_USE'
  /** No account registered with this email (doctors must sign up first). */
  | 'NO_ACCOUNT'
  | 'ALREADY_DOCTOR'
  /** Admins cannot change their own role. */
  | 'SELF_ROLE'
  /** Doctor with appointments cannot lose the doctor role (deactivate instead). */
  | 'ROLE_BLOCKED'
  /** Check-in: this appointment was already checked in. */
  | 'ALREADY_CHECKED_IN'
  /** Check-in: the appointment is on another day. */
  | 'WRONG_DAY'
  /** The patient already used the one change allowed within 24 h of the visit. */
  | 'RESCHEDULE_LIMIT'
  /** Slot is locked due to doctor absence. */
  | 'SLOT_LOCKED'
  /** Doctor is absent during the target date/session. */
  | 'DOCTOR_ABSENT'
  /** Deposit payment is required by no-show risk policy before booking. */
  | 'DEPOSIT_REQUIRED'
  /** The clinic has not set up a bank account for transfers. */
  | 'ONLINE_PAYMENT_OFF'
  /** The service must be paid before it is done (emergencies excepted). */
  | 'PAYMENT_REQUIRED'
  /** Accepted services are neither done nor cancelled yet. */
  | 'SERVICES_OPEN'
  /** The patient reported a transfer that nobody has checked yet. */
  | 'TRANSFER_PENDING'
  /** SePay's API cannot be asked for transfers: not connected yet, or its token is missing or wrong. */
  | 'BANK_SYNC_OFF'
  /** SePay's API or the server gave no usable answer. */
  | 'BANK_SYNC_FAILED'
  /** Operation cannot be completed while offline (requires server verification). */
  | 'OFFLINE_NOT_ALLOWED'
  /** Duplicate request suppressed by idempotency key. */
  | 'DUPLICATE_REQUEST'
  /** Invalid coordinates or branch data. */
  | 'INVALID_COORDINATES'
  /** Prescription schedule not explicitly specified by doctor. */
  | 'PRESCRIPTION_SCHEDULE_INCOMPLETE'
  /** Indoor map version is not a draft and cannot be edited directly. */
  | 'INDOOR_VERSION_LOCKED'
  /** Indoor map failed pre-publish validation. */
  | 'INDOOR_MAP_INVALID'
  /** Database schema or RPC migration is missing on the connected Supabase project. */
  | 'SCHEMA_OUTDATED'
  /** Network failure (retryable). */
  | 'NETWORK_ERROR'
  | 'UNKNOWN';

export class AppError extends Error {
  constructor(public readonly code: AppErrorCode) {
    super(code);
    this.name = 'AppError';
  }
}

export const errorCode = (error: unknown): AppErrorCode =>
  error instanceof AppError ? error.code : 'UNKNOWN';
