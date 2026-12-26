import { createURL } from 'expo-linking';
import { useEffect, useRef, useState } from 'react';

import { confirmPasswordReset, finishPasswordReset, requestPasswordReset } from '@/core/data/auth-repository';
import { errorCode, type AppErrorCode } from '@/core/errors';
import { useSession } from '@/shared/session/session';

import { useAuthEmail } from './use-auth-email';
import { RESEND_SECONDS, useCooldown } from './use-cooldown';

type Step = 'email' | 'sent' | 'checking' | 'password';

/**
 * Forgot password: email → code or link from that email → new password → signed in.
 * `linkCode` / `linkFailed` come from the link; mount again (React `key`) when they change.
 */
export function useForgotPassword({ linkCode, linkFailed }: { linkCode?: string; linkFailed: boolean }) {
  const { signIn } = useSession();
  const [step, setStep] = useState<Step>(linkCode ? 'checking' : 'email');
  const { email, setEmail } = useAuthEmail();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorCode | null>(linkFailed ? 'RESET_EXPIRED' : null);
  const [wait, setWait] = useCooldown();

  const usedCode = useRef<string>(undefined);
  useEffect(() => {
    if (!linkCode || usedCode.current === linkCode) return;
    usedCode.current = linkCode; // A link works once; never send it twice.
    confirmPasswordReset({ linkCode }).then(
      () => setStep('password'),
      (err: unknown) => {
        setError(errorCode(err));
        setStep('email');
      },
    );
  }, [linkCode]);

  async function attempt(action: () => Promise<void>): Promise<AppErrorCode | null> {
    setBusy(true);
    setError(null);
    try {
      await action();
      return null;
    } catch (err) {
      const code = errorCode(err);
      setError(code);
      return code;
    } finally {
      setBusy(false);
    }
  }

  return {
    step,
    email,
    setEmail,
    busy,
    error,
    /** Seconds until another email may be asked for. */
    wait,
    startOver: () => {
      setError(null);
      setStep('email');
    },
    send: () =>
      attempt(async () => {
        await requestPasswordReset(email, createURL('/forgot-password'));
        setWait(RESEND_SECONDS);
        setStep('sent');
      }),
    checkCode: (token: string) =>
      attempt(async () => {
        await confirmPasswordReset({ email, token });
        setStep('password');
      }),
    /** Resolves to true when signed in, false when the password is saved but signing in has to be done by hand. */
    save: async (password: string): Promise<boolean | null> => {
      let signedIn = false;
      const failure = await attempt(async () => {
        const address = await finishPasswordReset(password);
        setEmail(address);
        signedIn = await signIn(address, password).then(
          () => true,
          () => false,
        );
      });
      if (failure === 'RESET_EXPIRED') setStep('email');
      return failure ? null : signedIn;
    },
  };
}
