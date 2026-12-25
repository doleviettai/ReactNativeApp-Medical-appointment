/**
 * Native voice guidance adapter (optional Vietnamese turn-by-turn speech).
 * Safe no-op until `expo-speech` is installed in a dev build.
 */
export function isVoiceGuidanceSupported(): boolean {
  return false;
}

export function speakVietnamese(_text: string): void {
  // No-op without expo-speech
}

export function stopVoiceGuidance(): void {
  // No-op
}
