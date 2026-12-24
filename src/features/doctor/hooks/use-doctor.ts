import { useCallback, useState } from 'react';

import { doctorAct, doctorAddSlots, doctorDeleteSlot, doctorReschedule, getDoctorWorkspace, saveProfessional } from '@/core/data/clinic-repository';
import type { DoctorAction } from '@/core/domain/types';
import { errorCode, type AppErrorCode } from '@/core/errors';
import { useSession } from '@/shared/session/session';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

/** Doctor's own profile + all of their appointments (web: DoctorProvider snapshot). */
export const useDoctorWorkspace = (userId: string | undefined) =>
  useQuery(userId ? `doctor-workspace:${userId}` : null, () => getDoctorWorkspace(userId!));

/** Runs a workflow action; `pendingId` marks the appointment being processed. */
export function useDoctorAction(userId: string | undefined) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const run = useCallback(
    async (
      appointmentId: string,
      action: DoctorAction,
      input?: { note?: string; reason?: string },
    ): Promise<{ ok: true } | { ok: false; code: AppErrorCode }> => {
      if (!userId) return { ok: false, code: 'FORBIDDEN' };
      setPendingId(appointmentId);
      try {
        await doctorAct(userId, appointmentId, action, input);
        return { ok: true };
      } catch (err) {
        return { ok: false, code: errorCode(err) };
      } finally {
        setPendingId(null);
      }
    },
    [userId],
  );
  return { run, pendingId };
}

const DOCTOR_MUTATIONS = { saveProfessional, doctorAddSlots, doctorDeleteSlot, doctorReschedule };
type Mutations = typeof DOCTOR_MUTATIONS;
type Bound<F> = F extends (userId: string, ...rest: infer A) => Promise<infer R> ? [A, R] : never;

/** `useDoctorMutation('doctorAddSlots')` → `{ run(drafts), busy }` with the signed-in doctor's id bound. */
export function useDoctorMutation<K extends keyof Mutations>(name: K) {
  const { user } = useSession();
  const userId = user?.id ?? '';
  const fn = useCallback(
    (...args: Bound<Mutations[K]>[0]) =>
      (DOCTOR_MUTATIONS[name] as unknown as (id: string, ...rest: unknown[]) => Promise<Bound<Mutations[K]>[1]>)(userId, ...args),
    [userId, name],
  );
  return useMutation(fn);
}
