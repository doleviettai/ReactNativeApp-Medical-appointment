"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.env = void 0;
/**
 * Client-side environment variables.
 *
 * Only variables prefixed with `EXPO_PUBLIC_` are inlined into the bundle.
 * They must be read with a static `process.env.EXPO_PUBLIC_X` access
 * (no destructuring, no dynamic keys) or Metro will not inline them.
 * Never put secrets here — everything in EXPO_PUBLIC_ ships to the client.
 */
exports.env = {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000',
    /** Clinic hotline shown to patients ("Gọi phòng khám"). Empty = the call button is hidden. */
    clinicPhone: process.env.EXPO_PUBLIC_CLINIC_PHONE ?? '1900 6868',
    /** Optional external routing API base URL (e.g. OSRM / OpenRouteService proxy). Empty = Haversine fallback estimate. */
    routingApiUrl: process.env.EXPO_PUBLIC_ROUTING_API_URL ?? '',
    /** Optional routing provider API key (public/client-safe only; never put server secrets here). */
    routingApiKey: process.env.EXPO_PUBLIC_ROUTING_API_KEY ?? '',
};
