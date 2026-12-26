import { createURL } from 'expo-linking';
import { useState } from 'react';

import { resendConfirmation } from '@/core/data/auth-repository';
import { errorCode, type AppErrorCode } from '@/core/errors';

import { RESEND_SECONDS, useCooldown } from './use-cooldown';

/** App screen opened by the link in the confirmation email. */
export const confirmedUrl = () => createURL('/login', { queryParams: { confirmed: '1' } });

/** Sends the "confirm your email" message again. `justSent`: one left a moment ago, so wait before the next. */
export function useConfirmationEmail(email: string, justSent: boolean) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(justSent);
  const [error, setError] = useState<AppErrorCode | null>(null);
  const [wait, setWait] = useCooldown(justSent ? RESEND_SECONDS : 0);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await resendConfirmation(email, confirmedUrl());
      setSent(true);
      setWait(RESEND_SECONDS);
    } catch (err) {
      setError(errorCode(err));
    } finally {
      setBusy(false);
    }
  }

  return { busy, sent, error, /** Seconds until another email may be asked for. */ wait, send };
}
