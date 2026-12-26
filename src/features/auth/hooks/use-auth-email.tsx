import { createContext, use, useState, type ReactNode } from 'react';

const AuthEmailContext = createContext<{ email: string; setEmail: (email: string) => void } | null>(null);

/**
 * The email typed on one of the signed-out screens, so it does not have to be typed again on the next one.
 * Lives in the `(auth)` layout: it is forgotten once someone signs in.
 */
export function AuthEmailProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState('');
  return <AuthEmailContext value={{ email, setEmail }}>{children}</AuthEmailContext>;
}

export function useAuthEmail() {
  const value = use(AuthEmailContext);
  if (!value) throw new Error('useAuthEmail must be used inside <AuthEmailProvider>');
  return value;
}
