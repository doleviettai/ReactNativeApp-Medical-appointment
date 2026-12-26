import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { env } from '@/core/config/env';
import { configureRemote, isRemote, refreshRemote } from '@/core/data/remote';
import { MemoryStorage } from '@/core/storage/storage';
import { authStorage } from '@/shared/platform/auth-storage';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

/**
 * Storage of the "forgot password" client. The verifier has to survive while the user reads the email in
 * another app; the session it leads to stays in memory, so an unfinished reset never opens an account.
 */
function recoveryStorage() {
  const kept = createOfflineStorage();
  const memory = new MemoryStorage();
  const pick = (key: string) => (key.includes('code-verifier') ? kept : memory);
  return {
    getItem: (key: string) => pick(key).getItem(key),
    setItem: (key: string, value: string) => pick(key).setItem(key, value),
    removeItem: (key: string) => pick(key).removeItem(key),
  };
}

/**
 * Connects the repositories to Supabase when EXPO_PUBLIC_SUPABASE_URL and
 * EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are set; otherwise the app keeps using demo data.
 */
export function connectSupabase() {
  if (isRemote() || !env.supabaseUrl || !env.supabaseKey) return;
  // A secret key bypasses every permission rule and would be readable by anyone who downloads the app.
  if (env.supabaseKey.startsWith('sb_secret_')) {
    throw new Error('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY phải là Publishable key (sb_publishable_…), không phải Secret key.');
  }
  // PKCE: the link in an email is useless to anyone who did not ask for it on this device, and carries no session.
  const client = createClient(env.supabaseUrl, env.supabaseKey, {
    auth: { storage: authStorage, flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const recovery = createClient(env.supabaseUrl, env.supabaseKey, {
    auth: { storage: recoveryStorage(), storageKey: 'cc-recovery', flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false },
  });
  configureRemote(client, recovery.auth);

  AppState.addEventListener('change', (state) => {
    // On native, timers stop in the background; on web supabase-js handles tab visibility itself.
    if (Platform.OS !== 'web') {
      if (state === 'active') void client.auth.startAutoRefresh();
      else void client.auth.stopAutoRefresh();
    }
    if (state === 'active') refreshRemote();
  });
}
