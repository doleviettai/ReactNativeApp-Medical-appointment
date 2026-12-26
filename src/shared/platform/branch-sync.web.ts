import {
  applySyncedBranchSnapshot,
  registerBranchPersistListener,
  type BranchSyncSnapshot,
} from '@/core/data/branch-repository';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

const CENTRAL_BRANCHES_KEY = 'cliniccare:central:branches:v1';
const CHANNEL_NAME = 'cliniccare-branch-location-sync';
const storage = createOfflineStorage();

interface BroadcastChannelLike {
  postMessage(msg: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  close(): void;
}

type BroadcastChannelCtor = new (name: string) => BroadcastChannelLike;

let channel: BroadcastChannelLike | null = null;
let initialized = false;

function getChannel(): BroadcastChannelLike | null {
  if (channel) return channel;
  const Ctor = (globalThis as { BroadcastChannel?: BroadcastChannelCtor }).BroadcastChannel;
  if (!Ctor) return null;
  try {
    channel = new Ctor(CHANNEL_NAME);
    return channel;
  } catch {
    return null;
  }
}

/**
 * Web centralized branch sync adapter:
 * - Persists Admin location updates in IndexedDB (survives reload without using `localStorage`, R3).
 * - Broadcasts realtime updates across open browser tabs via BroadcastChannel so Doctor & Patient
 *   receive new clinic coordinates immediately without logging out or reloading.
 */
export async function hydrateBranchLocations(): Promise<boolean> {
  try {
    const raw = await storage.getItem(CENTRAL_BRANCHES_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<BranchSyncSnapshot>;
    return applySyncedBranchSnapshot(parsed);
  } catch {
    return false;
  }
}

export function initBranchLocationSync(): () => void {
  const ch = getChannel();
  if (ch) {
    ch.onmessage = (ev) => {
      const data = ev.data as { type?: string; snapshot?: Partial<BranchSyncSnapshot> } | null;
      if (data?.type === 'BRANCH_LOCATION_UPDATED' && data.snapshot) {
        applySyncedBranchSnapshot(data.snapshot);
      }
    };
  }

  if (!initialized) {
    initialized = true;
    registerBranchPersistListener(async (snapshot) => {
      try {
        await storage.setItem(CENTRAL_BRANCHES_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage errors
      }
      try {
        getChannel()?.postMessage({ type: 'BRANCH_LOCATION_UPDATED', snapshot });
      } catch {
        // Ignore broadcast errors
      }
    });
  }

  void hydrateBranchLocations();

  return () => {
    // Keep channel open for app lifetime so cross-tab updates are never missed
  };
}
