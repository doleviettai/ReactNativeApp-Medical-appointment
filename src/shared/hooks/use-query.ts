import { useCallback, useEffect, useRef, useState } from 'react';

import { subscribe } from '@/core/data/clinic-repository';

export interface QueryState<T> {
  /** Data for the current `key` only (undefined while the first fetch for a new key runs). */
  data: T | undefined;
  loading: boolean;
  error: unknown;
  reload: () => void;
}

/**
 * Minimal async query hook: runs `fetcher` when `key` changes, and silently re-runs it whenever the
 * repository reports a mutation (so every screen stays in sync after booking/cancelling).
 * Pass `key = null` to skip fetching.
 */
export function useQuery<T>(key: string | null, fetcher: () => Promise<T>): QueryState<T> {
  const [result, setResult] = useState<{ key: string | null; data?: T; error: unknown }>({ key: null, error: null });
  const [reloading, setReloading] = useState(false);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    if (key === null) return;
    let active = true;
    fetcherRef
      .current()
      .then((data) => active && setResult({ key, data, error: null }))
      .catch((error: unknown) => active && setResult((previous) => ({ key, data: previous.key === key ? previous.data : undefined, error })))
      .finally(() => active && setReloading(false));
    return () => {
      active = false;
    };
  }, [key, tick]);

  useEffect(() => subscribe(() => setTick((t) => t + 1)), []);

  const reload = useCallback(() => {
    setReloading(true);
    setTick((t) => t + 1);
  }, []);

  const current = result.key === key;
  return {
    data: current ? result.data : undefined,
    error: current ? result.error : null,
    loading: key !== null && (!current || reloading),
    reload,
  };
}
