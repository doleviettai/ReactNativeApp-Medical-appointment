import { createContext, use, useMemo, useState, type ReactNode } from 'react';

/**
 * In-app text size on top of the OS font scale (RN `allowFontScaling` stays on).
 * The patient portal defaults to "large" because many patients are older or rarely use phones.
 */
export type TextScale = 1 | 1.15 | 1.3;
export const TEXT_SCALES: readonly TextScale[] = [1, 1.15, 1.3];

const TextScaleContext = createContext<{ scale: TextScale; setScale: (s: TextScale) => void }>({
  scale: 1,
  setScale: () => {},
});

export function TextScaleProvider({ initial = 1, children }: { initial?: TextScale; children: ReactNode }) {
  const [scale, setScale] = useState<TextScale>(initial);
  const value = useMemo(() => ({ scale, setScale }), [scale]);
  return <TextScaleContext value={value}>{children}</TextScaleContext>;
}

/** Current multiplier (1 outside a provider) and its setter. */
export const useTextScale = () => use(TextScaleContext);
