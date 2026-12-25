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
    /**
     * Optional backend routing proxy base URL (OSRM-compatible).
     * Never expose paid map/routing provider API keys in EXPO_PUBLIC_* client env vars —
     * keep provider secrets strictly on the backend proxy.
     */
    routingApiUrl: process.env.EXPO_PUBLIC_ROUTING_API_URL ?? '',
    /** Optional backend geocoding proxy base URL (Nominatim-compatible). Empty = public OSM Nominatim. */
    geocodingApiUrl: process.env.EXPO_PUBLIC_GEOCODING_API_URL ?? '',
};
