import {
  adminListBranchLocationHistory,
  adminSaveBranch,
  fetchNavigationRoute,
  fetchRouteEstimate,
  getBranchById,
  getBranchForDoctor,
  listBranches,
  reverseGeocode,
  scheduleTravelReminder,
  searchAddresses,
  type BranchFilter,
} from '@/core/data/branch-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export function useBranches(filter: BranchFilter = {}) {
  const key = [
    'branches',
    filter.specialtyId ?? '',
    filter.doctorId ?? '',
    filter.includeInactive ? '1' : '0',
    filter.query ?? '',
    filter.city ?? '',
    filter.district ?? '',
    filter.maxDistanceKm ?? '',
    filter.userCoords ? `${filter.userCoords.latitude.toFixed(4)},${filter.userCoords.longitude.toFixed(4)}` : '',
  ].join(':');
  return useQuery(key, () => listBranches(filter));
}

export function useBranch(branchId?: string | null) {
  return useQuery(branchId ? `branch:${branchId}` : null, () => getBranchById(branchId!));
}

export function useDoctorBranch(userId?: string | null) {
  return useQuery(userId ? `doctor-branch:${userId}` : null, () => getBranchForDoctor(userId!));
}

export function useBranchLocationHistory(adminId?: string | null, branchId?: string) {
  return useQuery(
    adminId ? `branch-history:${adminId}:${branchId ?? 'all'}` : null,
    () => adminListBranchLocationHistory(adminId!, branchId),
  );
}

export const useSaveBranch = () => useMutation(adminSaveBranch);
export const useAddressSearch = () => useMutation(searchAddresses);
export const useReverseGeocode = () => useMutation(reverseGeocode);
export const useRouteEstimate = () => useMutation(fetchRouteEstimate);
export const useNavigationRoute = () => useMutation(fetchNavigationRoute);
export const useScheduleTravelReminder = () => useMutation(scheduleTravelReminder);
