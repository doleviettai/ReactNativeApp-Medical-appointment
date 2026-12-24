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
  | 'UNKNOWN';

export class AppError extends Error {
  constructor(public readonly code: AppErrorCode) {
    super(code);
    this.name = 'AppError';
  }
}

export const errorCode = (error: unknown): AppErrorCode =>
  error instanceof AppError ? error.code : 'UNKNOWN';
