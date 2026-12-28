import {
  adminCheckBranchDependencies,
  adminDeleteBranch,
  adminListBranchLocationHistory,
  adminRestoreBranchLocation,
  adminSaveBranch,
  adminSetBranchStatus,
  adminUpdateGpsSettings,
  fetchNavigationRoute,
  fetchRouteEstimate,
  getBranchById,
  getBranchForDoctor,
  getGpsSettings,
  listBranches,
  reverseGeocode,
  scheduleTravelReminder,
  searchAddresses,
  type BranchFilter,
} from '@/core/data/branch-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';
import { mapFetch } from '@/shared/platform/map-client';

// Map services only answer apps that say who they are, so every call goes through `mapFetch`.
const findAddresses: typeof searchAddresses = (query, options) =>
  searchAddresses(query, { ...options, fetchImpl: mapFetch });
const findAddressAt: typeof reverseGeocode = (coords, options) =>
  reverseGeocode(coords, { ...options, fetchImpl: mapFetch });
const estimateRoute: typeof fetchRouteEstimate = (from, to, options) =>
  fetchRouteEstimate(from, to, { ...options, fetchImpl: mapFetch });
const findRoute: typeof fetchNavigationRoute = (from, to, options) =>
  fetchNavigationRoute(from, to, { ...options, fetchImpl: mapFetch });

export function useBranches(filter: BranchFilter = {}) {
  const key = [
    'branches',
    filter.specialtyId ?? '',
    filter.doctorId ?? '',
    filter.includeInactive ? '1' : '0',
    filter.includeDeleted ? '1' : '0',
    filter.status ?? 'all',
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

export function useGpsSettings() {
  return useQuery('gps-settings', () => getGpsSettings());
}

export const useSaveBranch = () => useMutation(adminSaveBranch);
export const useCheckBranchDependencies = () => useMutation(adminCheckBranchDependencies);
export const useSetBranchStatus = () => useMutation(adminSetBranchStatus);
export const useDeleteBranch = () => useMutation(adminDeleteBranch);
export const useRestoreBranchLocation = () => useMutation(adminRestoreBranchLocation);
export const useUpdateGpsSettings = () => useMutation(adminUpdateGpsSettings);
export const useAddressSearch = () => useMutation(findAddresses);
export const useReverseGeocode = () => useMutation(findAddressAt);
export const useRouteEstimate = () => useMutation(estimateRoute);
export const useNavigationRoute = () => useMutation(findRoute);
export const useScheduleTravelReminder = () => useMutation(scheduleTravelReminder);
