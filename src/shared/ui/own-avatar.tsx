import { getProfile } from '@/core/data/clinic-repository';
import type { SessionUser } from '@/core/domain/types';
import { useQuery } from '@/shared/hooks/use-query';
import { Avatar } from '@/shared/ui/avatar';

/** Photo of the signed-in account; follows a photo changed on the profile screen. */
export function OwnAvatar({ user, size }: { user: SessionUser; size?: number }) {
  const { data } = useQuery(`profile:${user.id}`, () => getProfile(user.id));
  return <Avatar name={user.full_name} url={data?.avatar_url} size={size} />;
}
