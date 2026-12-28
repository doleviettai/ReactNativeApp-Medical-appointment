import type { KeyValueStorage } from './storage';

export const indoorSelectionKey = (userId: string, branchId: string) =>
  'cliniccare:indoor-selection:' + encodeURIComponent(userId) + ':' + encodeURIComponent(branchId);

export async function readIndoorSelection(storage: KeyValueStorage, userId: string, branchId: string): Promise<string | undefined> {
  return (await storage.getItem(indoorSelectionKey(userId, branchId))) || undefined;
}
export async function writeIndoorSelection(storage: KeyValueStorage, userId: string, branchId: string, versionId?: string): Promise<void> {
  const key = indoorSelectionKey(userId, branchId);
  if (versionId) await storage.setItem(key, versionId);
  else await storage.removeItem(key);
}
