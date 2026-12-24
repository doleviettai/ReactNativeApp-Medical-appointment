import { useCallback, useState } from 'react';

import { errorCode, type AppErrorCode } from '@/core/errors';

export type MutationResult<R = unknown> = { ok: true; value: R } | { ok: false; code: AppErrorCode };

/**
 * Wraps an async repository call with a busy flag and an error-code result; the UI decides the
 * Vietnamese message (see `ERROR_MESSAGE`). Pass a stable function (module-level or useCallback).
 */
export function useMutation<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (...args: A): Promise<MutationResult<R>> => {
      setBusy(true);
      try {
        return { ok: true, value: await fn(...args) };
      } catch (err) {
        return { ok: false, code: errorCode(err) };
      } finally {
        setBusy(false);
      }
    },
    [fn],
  );
  return { run, busy };
}
