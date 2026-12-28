import { useEffect } from 'react';
import { Platform } from 'react-native';

interface GlobalKeyTarget {
  addEventListener?: (type: string, listener: (ev: { key?: string }) => void) => void;
  removeEventListener?: (type: string, listener: (ev: { key?: string }) => void) => void;
}

/**
 * Listens for the Escape key on Web (no-op on iOS/Android) without referencing `window`/`document`
 * (complies with docs/MIGRATION_RULES.md R3).
 */
export function useEscapeKey(active: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!active || Platform.OS !== 'web') return;
    const g = globalThis as GlobalKeyTarget;
    if (!g.addEventListener || !g.removeEventListener) return;
    const handler = (ev: { key?: string }) => {
      if (ev.key === 'Escape') onEscape();
    };
    g.addEventListener('keydown', handler);
    return () => {
      g.removeEventListener?.('keydown', handler);
    };
  }, [active, onEscape]);
}
