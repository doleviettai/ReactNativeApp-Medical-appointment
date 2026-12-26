import Storage from 'expo-sqlite/kv-store';

/** Where supabase-js keeps the session on iOS/Android (the app's private database). */
export const authStorage: { getItem: (k: string) => Promise<string | null>; setItem: (k: string, v: string) => Promise<void>; removeItem: (k: string) => Promise<void> } | undefined =
  Storage;
