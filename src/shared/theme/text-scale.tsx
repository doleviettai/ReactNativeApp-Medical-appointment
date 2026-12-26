import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';

import { createOfflineStorage } from '@/shared/platform/offline-storage';

/**
 * In-app text size on top of the OS font scale (RN `allowFontScaling` stays on).
 * The patient portal defaults to "large" because many patients are older or rarely use phones.
 */
export type TextScale = 1 | 1.15 | 1.3;
export const TEXT_SCALES: readonly TextScale[] = [1, 1.15, 1.3];

const storage = createOfflineStorage();
const STORAGE_KEY = 'cc_text_scale';

const TextScaleContext = createContext<{ scale: TextScale; setScale: (s: TextScale) => void }>({
  scale: 1,
  setScale: () => {},
});

export function TextScaleProvider({ initial = 1, children }: { initial?: TextScale; children: ReactNode }) {
  const [scale, setScaleState] = useState<TextScale>(initial);

  useEffect(() => {
    let active = true;
    void storage.getItem(STORAGE_KEY).then((saved) => {
      const match = TEXT_SCALES.find((s) => String(s) === saved);
      if (active && match) setScaleState(match);
    });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(
    () => ({
      scale,
      setScale: (next: TextScale) => {
        setScaleState(next);
        void storage.setItem(STORAGE_KEY, String(next));
      },
    }),
    [scale],
  );
  return <TextScaleContext value={value}>{children}</TextScaleContext>;
}

/** Current multiplier (1 outside a provider) and its setter. */
export const useTextScale = () => use(TextScaleContext);
