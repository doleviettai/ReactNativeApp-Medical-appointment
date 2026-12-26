import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { AppState } from 'react-native';

import { env } from '@/core/config/env';

const PROBE_TIMEOUT_MS = 5000;
/** Wi-Fi without internet sends no event when the internet stops or comes back, so ask again now and then. */
const PROBE_AGAIN_MS = 15_000;

let online = true;
let checks = 0;
let probeTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<(online: boolean) => void>();

/** Any answer from the server counts, whatever its status. */
async function serverAnswers(): Promise<boolean> {
  if (!env.supabaseUrl) return false;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
  try {
    await fetch(`${env.supabaseUrl}/auth/v1/health`, { signal: abort.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The system's own answer is only trusted when it says "online". Some networks block the check phones use,
 * and switching from Wi-Fi to 4G reports "none" for a moment, so anything else is confirmed with the server,
 * again and again: right after a loss, an open connection may still answer once.
 */
async function update(state: NetworkState) {
  const check = ++checks;
  clearTimeout(probeTimer);
  const confirmed = state.isConnected && state.isInternetReachable;
  const next = confirmed || (await serverAnswers());
  if (check !== checks) return;
  if (!confirmed && AppState.currentState === 'active') probeTimer = setTimeout(refresh, PROBE_AGAIN_MS);
  if (next === online) return;
  online = next;
  listeners.forEach((listener) => listener(next));
}

function refresh() {
  getNetworkStateAsync().then(update, () => undefined);
}

export function getInitialOnlineState(): boolean {
  return online;
}

/** Reports going offline and coming back, also when it happened while the app was in the background. */
export function subscribeNetworkStatus(onChange: (online: boolean) => void): () => void {
  listeners.add(onChange);
  const network = addNetworkStateListener((state) => void update(state));
  const app = AppState.addEventListener('change', (state) => {
    if (state === 'active') refresh();
  });
  refresh();
  return () => {
    listeners.delete(onChange);
    network.remove();
    app.remove();
    clearTimeout(probeTimer);
  };
}
