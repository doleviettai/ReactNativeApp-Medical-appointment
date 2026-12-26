import { checkIn, findByCheckInCode, listTodayArrivals, setPriority } from '@/core/data/check-in-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

/** Today's patients at the reception desk (admin: whole clinic, doctor: own patients). */
export const useTodayArrivals = (userId: string | undefined) =>
  useQuery(userId ? `arrivals:${userId}` : null, () => listTodayArrivals(userId!));

export const useFindByCode = () => useMutation(findByCheckInCode);
export const useCheckIn = () => useMutation(checkIn);
export const useSetPriority = () => useMutation(setPriority);
