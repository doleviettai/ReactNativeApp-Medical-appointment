interface GlobalNetLike {
  navigator?: { onLine?: boolean };
  addEventListener?: (type: string, cb: () => void) => void;
  removeEventListener?: (type: string, cb: () => void) => void;
}

export function getInitialOnlineState(): boolean {
  const g = globalThis as GlobalNetLike;
  return g.navigator?.onLine ?? true;
}

export function subscribeNetworkStatus(onChange: (online: boolean) => void): () => void {
  const g = globalThis as GlobalNetLike;
  const onOnline = () => onChange(true);
  const onOffline = () => onChange(false);
  g.addEventListener?.('online', onOnline);
  g.addEventListener?.('offline', onOffline);
  return () => {
    g.removeEventListener?.('online', onOnline);
    g.removeEventListener?.('offline', onOffline);
  };
}
