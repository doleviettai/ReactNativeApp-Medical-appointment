import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

/**
 * Android only accepts a bare language code: with `vi-VN` expo-speech silently falls back to the phone's
 * own language and reads Vietnamese text with, for example, an English voice. iOS needs the full tag.
 */
const LANGUAGE = Platform.select({ android: 'vi', default: 'vi-VN' });

let vietnameseVoiceFound = false;
/** Number of the latest request; an older one that is still waiting must stay silent. */
let latestRequest = 0;

/** Native voice guidance adapter (`expo-speech`), off until the user turns it on. */
export function isVoiceGuidanceSupported(): boolean {
  return true;
}

/** False when the phone has no Vietnamese voice yet; the user can add one in the phone's settings. */
export async function hasVietnameseVoice(): Promise<boolean> {
  if (vietnameseVoiceFound) return true;
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    vietnameseVoiceFound = voices.some((voice) => /^vie?([-_]|$)/i.test(voice.language));
    return vietnameseVoiceFound;
  } catch {
    // Some speech engines cannot list their voices. Let them try.
    return true;
  }
}

/** Reads the text aloud and cuts off whatever was being read before. */
export function speakVietnamese(text: string): void {
  const words = text.trim();
  if (!words) return;
  const request = ++latestRequest;
  void Promise.all([hasVietnameseVoice(), Speech.stop()])
    .then(([ready]) => {
      if (ready && request === latestRequest) Speech.speak(words, { language: LANGUAGE, rate: 1 });
    })
    .catch(() => {
      // Speech is an extra: the steps stay readable on screen
    });
}

export function stopVoiceGuidance(): void {
  // Nothing was ever read, so do not start the speech engine just to stop it.
  if (latestRequest === 0) return;
  latestRequest += 1;
  Speech.stop().catch(() => {});
}
