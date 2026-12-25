import { AppState } from 'react-native';

/**
 * Native network status subscription.
 * Defaults to online; integrates cleanly with AppState foreground events to trigger sync.
 */
export function getInitialOnlineState(): boolean {
  return true;
}

export function subscribeNetworkStatus(onChange: (online: boolean) => void): () => void {
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') onChange(true);
  });
  return () => sub.remove();
}
