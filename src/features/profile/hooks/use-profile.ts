import { getProfile, updateProfile } from '@/core/data/clinic-repository';
import { useQuery } from '@/shared/hooks/use-query';

export const useProfile = (userId: string) => useQuery(`profile:${userId}`, () => getProfile(userId));

export { updateProfile };
