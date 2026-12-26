/**
 * Error codes thrown by the data layer. UI maps them to Vietnamese text
 * (see `@/shared/i18n/vi`), so core stays free of user-facing strings.
 */
export type AppErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_TAKEN'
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
  /** Slot is locked due to doctor absence. */
  | 'SLOT_LOCKED'
  /** Doctor is absent during the target date/session. */
  | 'DOCTOR_ABSENT'
  /** Deposit payment is required by no-show risk policy before booking. */
  | 'DEPOSIT_REQUIRED'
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
