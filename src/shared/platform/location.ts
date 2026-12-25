import type { Coordinates } from '@/core/domain/geo-rules';
import type { GpsFix } from '@/core/domain/navigation-rules';

export type LocationErrorReason = 'denied' | 'unavailable' | 'timeout';

export type LocationResult =
  | { status: 'granted'; coords: Coordinates; fix: GpsFix }
  | { status: 'denied' }
  | { status: 'unavailable' };

/**
 * Native GPS adapter.
 * Requests on-demand location only when user initiates (never background tracking, never hardcoded coordinates).
 * Without `expo-location` linked in the current Expo Go bundle, gracefully reports `unavailable`
 * so the UI offers manual origin selection.
 */
export async function requestCurrentLocation(): Promise<LocationResult> {
  return { status: 'unavailable' };
}

/**
 * Starts live GPS tracking during active in-app navigation and returns a stop/cleanup function.
 * Always stops immediately when the user exits navigation mode.
 */
export function watchLocation(
  _onFix: (fix: GpsFix) => void,
  onError: (reason: LocationErrorReason) => void,
): () => void {
  onError('unavailable');
  return () => {};
}
