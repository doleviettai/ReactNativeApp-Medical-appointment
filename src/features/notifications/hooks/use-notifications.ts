import { listNotifications, markNotificationsRead } from '@/core/data/notification-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';
import { useSession } from '@/shared/session/session';

export function useNotifications() {
  const { user } = useSession();
  const userId = user?.id ?? '';
  return useQuery(user ? `notifications:${userId}` : null, () => listNotifications(userId));
}

export function useUnreadCount(): number {
  const { data } = useNotifications();
  return data?.filter((n) => !n.read_at).length ?? 0;
}

export const useMarkNotificationsRead = () => useMutation(markNotificationsRead);
