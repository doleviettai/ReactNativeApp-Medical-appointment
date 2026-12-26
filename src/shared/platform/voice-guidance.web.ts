interface SpeechSynthesisLike {
  cancel: () => void;
  speak: (utterance: unknown) => void;
}

interface SpeechGlobalLike {
  speechSynthesis?: SpeechSynthesisLike;
  SpeechSynthesisUtterance?: new (text: string) => { lang: string; rate: number };
}

/** Web voice guidance adapter using standard Web Speech API (`vi-VN`), disabled by default until user enables. */
export function isVoiceGuidanceSupported(): boolean {
  const g = globalThis as SpeechGlobalLike;
  return Boolean(g.speechSynthesis && g.SpeechSynthesisUtterance);
}

/** Browsers choose the closest voice they have, so there is nothing to check up front. */
export async function hasVietnameseVoice(): Promise<boolean> {
  return isVoiceGuidanceSupported();
}

export function speakVietnamese(text: string): void {
  const g = globalThis as SpeechGlobalLike;
  if (!g.speechSynthesis || !g.SpeechSynthesisUtterance || !text.trim()) return;
  try {
    g.speechSynthesis.cancel();
    const utterance = new g.SpeechSynthesisUtterance(text);
    utterance.lang = 'vi-VN';
    utterance.rate = 1.0;
    g.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis failures on restricted browsers
  }
}

export function stopVoiceGuidance(): void {
  const g = globalThis as SpeechGlobalLike;
  try {
    g.speechSynthesis?.cancel();
  } catch {
    // Ignore
  }
}
