import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import * as auth from '@/core/data/auth-repository';
import { isRemote } from '@/core/data/remote';
import type { SessionUser } from '@/core/domain/types';
import { readJson, writeJson } from '@/core/storage/storage';
import { cancelAllMedicationNotifications } from '@/shared/platform/local-notifications';
import { createOfflineStorage } from '@/shared/platform/offline-storage';
import { connectSupabase } from '@/shared/platform/supabase';

connectSupabase();

interface SessionValue {
  user: SessionUser | null;
  /** True while the saved session is being checked on app start. */
  restoring: boolean;
  signIn: (email: string, password: string) => Promise<SessionUser>;
  register: (input: auth.RegisterAccount) => Promise<SessionUser>;
  signOut: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

const storage = createOfflineStorage();
/** Last signed-in user (id, name, role), only used to open the offline screens. Tokens are kept by supabase-js. */
const LAST_USER_KEY = 'cc_last_user';

/** Auth session (Supabase Auth). The role decides which portal the root layout unlocks. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [restoring, setRestoring] = useState(isRemote);

  const enter = useCallback((next: SessionUser) => {
    setUser(next);
    if (isRemote()) void writeJson(storage, LAST_USER_KEY, next);
    return next;
  }, []);

  const leave = useCallback(() => {
    setUser(null);
    void storage.removeItem(LAST_USER_KEY);
    // Reminders of this account must not ring for whoever uses the phone next.
    void cancelAllMedicationNotifications();
  }, []);

  useEffect(() => {
    if (!isRemote()) return;
    let active = true;
    (async () => {
      try {
        const restored = await auth.restoreSession(await readJson<SessionUser>(storage, LAST_USER_KEY));
        if (active && restored) enter(restored);
      } catch {
        // An unreadable session just means signing in again.
      } finally {
        if (active) setRestoring(false);
      }
    })();
    const unsubscribe = auth.onSignedOut(leave);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [enter, leave]);

  const signIn = useCallback(async (email: string, password: string) => enter(await auth.signIn(email, password)), [enter]);

  const register = useCallback(
    async (input: auth.RegisterAccount) => enter(await auth.register(input)),
    [enter],
  );

  const signOut = useCallback(() => {
    leave();
    void auth.signOut();
  }, [leave]);

  const value = useMemo(
    () => ({ user, restoring, signIn, register, signOut }),
    [user, restoring, signIn, register, signOut],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
