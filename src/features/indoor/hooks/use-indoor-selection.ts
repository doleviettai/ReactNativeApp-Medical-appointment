import { useCallback, useEffect, useRef, useState } from 'react';

import { readIndoorSelection, writeIndoorSelection } from '@/core/storage/indoor-selection';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

const storage = createOfflineStorage();
const remembered = new Map<string, string | undefined>();

/** Hydrate before choosing a default; a slow read must never replace a new user selection. */
export function useIndoorSelection(userId: string | undefined, branchId: string) {
  const key = (userId ?? '') + ':' + branchId;
  const [state, setState] = useState<{ key: string; ready: boolean; id?: string }>({ key: '', ready: false });
  const revision = useRef(0);
  useEffect(() => {
    if (!userId || !branchId) return;
    let active = true;
    const initialRevision = revision.current;
    if (remembered.has(key)) {
      Promise.resolve().then(() => { if (active) setState({ key, ready: true, id: remembered.get(key) }); });
    } else {
      void readIndoorSelection(storage, userId, branchId).catch(() => undefined).then((id) => {
        if (!active || revision.current !== initialRevision) return;
        remembered.set(key, id);
        setState({ key, ready: true, id });
      });
    }
    return () => { active = false; };
  }, [userId, branchId, key]);
  const select = useCallback((id?: string) => {
    if (!userId || !branchId) return;
    revision.current++;
    remembered.set(key, id);
    setState({ key, ready: true, id });
    return writeIndoorSelection(storage, userId, branchId, id);
  }, [userId, branchId, key]);
  return { selectedVersionId: state.key === key ? state.id : undefined, selectionReady: state.key === key && state.ready, selectVersion: select };
}

/** Restore the branch too, so returning to the map opens the same branch/version pair. */
export function useIndoorBranchSelection(userId: string | undefined, initialBranch?: string) {
  const [state, setState] = useState<{ userId?: string; branchId: string }>({ branchId: initialBranch ?? '' });
  const revision = useRef(0);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    if (initialBranch) {
      Promise.resolve().then(() => { if (active) setState({ userId, branchId: initialBranch }); });
      return () => { active = false; };
    }
    const initialRevision = revision.current;
    void storage.getItem('cliniccare:indoor-last-branch:' + encodeURIComponent(userId)).catch(() => null).then((branchId) => {
      if (active && revision.current === initialRevision) setState({ userId, branchId: branchId ?? '' });
    });
    return () => { active = false; };
  }, [userId, initialBranch]);
  const selectBranch = useCallback((branchId: string) => {
    if (!userId) return;
    revision.current++;
    setState({ userId, branchId });
    return storage.setItem('cliniccare:indoor-last-branch:' + encodeURIComponent(userId), branchId);
  }, [userId]);
  return { branchId: state.userId === userId || initialBranch ? state.branchId : '', selectBranch };
}
