/** In-app notifications of the signed-in user (R5: pure TS). Rows are created by the server. */
import type { AppNotification } from '../domain/types';
import { isRemote, rpcWrite, sync } from './remote';
import { db, emitChange, nowIso } from './store';

export async function listNotifications(userId: string): Promise<AppNotification[]> {
  await sync(['notifications'], 120);
  return db.notifications
    .filter((n) => n.user_id === userId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((n) => ({ ...n }));
}

/** Marks the given notifications (or all of them) as read. */
export async function markNotificationsRead(userId: string, ids?: readonly string[]): Promise<void> {
  if (isRemote()) {
    await rpcWrite('app_mark_notifications_read', { p_ids: ids ? ids.map(Number) : null });
    return;
  }
  const readAt = nowIso();
  for (const n of db.notifications) {
    if (n.user_id === userId && !n.read_at && (!ids || ids.includes(n.id))) n.read_at = readAt;
  }
  emitChange();
}
