import { useCallback, useEffect, useState } from 'react';

import { getPatientDepositRequirement } from '@/core/data/clinic-repository';
import * as repo from '@/core/data/payment-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';
import { useSession } from '@/shared/session/session';

/** The signed-in patient's appointments, charges and ordered services. */
export function usePatientBilling() {
  const { user } = useSession();
  return useQuery(user?.role === 'patient' ? `billing:${user.id}` : null, () => repo.getPatientBilling(user!.id));
}

export const usePaymentSettings = () => useQuery('payment-settings', repo.getPaymentSettings);

/** `all` includes services that are switched off (administrators). */
export const useMedicalServices = (all = false) => useQuery(`medical-services:${all}`, () => repo.listMedicalServices(all));

export const useDepositRequirement = (userId: string | undefined) =>
  useQuery(userId ? `deposit-requirement:${userId}` : null, () => getPatientDepositRequirement(userId!));

const MUTATIONS = {
  payFee: repo.payFee,
  reportTransfer: repo.reportTransfer,
  simulateReceived: repo.simulateReceived,
  setRefundAccount: repo.setRefundAccount,
  orderServices: repo.orderServices,
  decideServices: repo.decideServices,
  finishService: repo.finishService,
  adminReceivePayment: repo.adminReceivePayment,
  adminRejectTransfer: repo.adminRejectTransfer,
  adminCollectFee: repo.adminCollectFee,
  adminRefund: repo.adminRefund,
  adminSaveService: repo.adminSaveService,
  adminSavePaymentSettings: repo.adminSavePaymentSettings,
};
type Mutations = typeof MUTATIONS;
type Bound<F> = F extends (userId: string, ...rest: infer A) => Promise<infer R> ? [A, R] : never;

/** `useBillingAction('payFee')` → `{ run(appointmentId), busy }` with the signed-in user's id bound. */
export function useBillingAction<K extends keyof Mutations>(name: K) {
  const { user } = useSession();
  const userId = user?.id ?? '';
  const fn = useCallback(
    (...args: Bound<Mutations[K]>[0]) =>
      (MUTATIONS[name] as unknown as (id: string, ...rest: unknown[]) => Promise<Bound<Mutations[K]>[1]>)(userId, ...args),
    [userId, name],
  );
  return useMutation(fn);
}

/** Current time, updated every second while `running` (hold countdown). */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}
