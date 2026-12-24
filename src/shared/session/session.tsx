import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';

import { registerPatient, signIn as repoSignIn } from '@/core/data/clinic-repository';
import type { SessionUser } from '@/core/domain/types';

interface SessionValue {
  user: SessionUser | null;
  signIn: (email: string, password: string) => Promise<SessionUser>;
  register: (input: { fullName: string; phone: string; email: string; password: string }) => Promise<SessionUser>;
  signOut: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Auth session (replaces lib/auth/context.tsx + Supabase cookies of the web app).
 * Role decides which portal the root layout unlocks: patient → /client, doctor → /doctor.
 * TODO: persist the session with expo-secure-store and use Supabase Auth instead of the mock.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);

  const signIn = useCallback(async (email: string, password: string) => {
    const next = await repoSignIn(email, password);
    setUser(next);
    return next;
  }, []);

  const register = useCallback(async (input: { fullName: string; phone: string; email: string; password: string }) => {
    const next = await registerPatient(input);
    setUser(next);
    return next;
  }, []);

  const signOut = useCallback(() => setUser(null), []);

  const value = useMemo(() => ({ user, signIn, register, signOut }), [user, signIn, register, signOut]);
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
