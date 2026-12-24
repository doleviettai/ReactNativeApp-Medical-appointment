/**
 * Client-side environment variables.
 *
 * Only variables prefixed with `EXPO_PUBLIC_` are inlined into the bundle.
 * They must be read with a static `process.env.EXPO_PUBLIC_X` access
 * (no destructuring, no dynamic keys) or Metro will not inline them.
 * Never put secrets here — everything in EXPO_PUBLIC_ ships to the client.
 */
export const env = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000',
  /** Clinic hotline shown to patients ("Gọi phòng khám"). Empty = the call button is hidden. */
  clinicPhone: process.env.EXPO_PUBLIC_CLINIC_PHONE ?? '',
} as const;
