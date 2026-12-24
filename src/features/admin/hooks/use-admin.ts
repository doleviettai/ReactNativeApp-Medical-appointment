import { useCallback } from 'react';

import * as repo from '@/core/data/admin-repository';
import { useSession } from '@/shared/session/session';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

/** The whole-clinic snapshot every admin screen derives its view from (refetches after mutations). */
export function useAdminSnapshot() {
  const { user } = useSession();
  const adminId = user?.role === 'admin' ? user.id : null;
  return useQuery(adminId ? 'admin-snapshot' : null, () => repo.getAdminSnapshot(adminId!));
}

type Repo = typeof repo;
/** Plain object view of the module so a computed lookup by name is allowed. */
const REPO: Repo = { ...repo };
type Tail<F> = F extends (adminId: string, ...rest: infer R) => Promise<infer T> ? [R, T] : never;

/**
 * `useAdminAction('adminConfirm')` → `{ run(ids), busy }`. Binds the signed-in admin's id so the
 * screens never pass it, and returns `{ ok, value } | { ok: false, code }`.
 */
export function useAdminAction<K extends Exclude<keyof Repo, 'getAdminSnapshot'>>(name: K) {
  const { user } = useSession();
  const adminId = user?.id ?? '';
  const fn = useCallback(
    (...args: Tail<Repo[K]>[0]) =>
      (REPO[name] as unknown as (id: string, ...rest: unknown[]) => Promise<Tail<Repo[K]>[1]>)(adminId, ...args),
    [adminId, name],
  );
  return useMutation(fn);
}
