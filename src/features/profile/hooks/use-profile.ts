import { removeAvatar, saveAvatar } from '@/core/data/avatar-repository';
import { getProfile, updateProfile } from '@/core/data/clinic-repository';
import { useMutation, type MutationResult } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';
import { pickSquarePhoto } from '@/shared/platform/pick-photo';

export const useProfile = (userId: string) => useQuery(`profile:${userId}`, () => getProfile(userId));

export { updateProfile };

const runTask = (task: () => Promise<void>) => task();

/** `choose` resolves to null when the user closes the photo picker without choosing. */
export function useProfilePhoto(userId: string) {
  const { run, busy } = useMutation(runTask);
  return {
    busy,
    remove: () => run(() => removeAvatar(userId)),
    // Not busy while the picker is open: browsers do not report that it was closed.
    choose: async (): Promise<MutationResult | null> => {
      let photo: string | null;
      try {
        photo = await pickSquarePhoto();
      } catch {
        return { ok: false, code: 'PHOTO_FAILED' };
      }
      return photo === null ? null : run(() => saveAvatar(userId, photo));
    },
  };
}
