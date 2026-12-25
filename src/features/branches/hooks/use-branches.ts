import {
  adminSaveBranch,
  fetchNavigationRoute,
  fetchRouteEstimate,
  listBranches,
  scheduleTravelReminder,
  type BranchFilter,
} from '@/core/data/branch-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export function useBranches(filter: BranchFilter = {}) {
  const key = `branches:${filter.specialtyId ?? ''}:${filter.doctorId ?? ''}:${filter.includeInactive ? '1' : '0'}`;
  return useQuery(key, () => listBranches(filter));
}

export const useSaveBranch = () => useMutation(adminSaveBranch);
export const useRouteEstimate = () => useMutation(fetchRouteEstimate);
export const useNavigationRoute = () => useMutation(fetchNavigationRoute);
export const useScheduleTravelReminder = () => useMutation(scheduleTravelReminder);
