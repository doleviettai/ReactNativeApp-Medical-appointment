import { listBranches } from '@/core/data/branch-repository';
import { adminDeleteBranchRoom, adminListBranchRooms, adminSaveBranchRoom } from '@/core/data/indoor-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export function useBranchRooms(adminId: string | undefined, branchId: string) {
  return useQuery(adminId && branchId ? 'indoor:catalog:' + adminId + ':' + branchId : null,
    () => adminListBranchRooms(adminId!, branchId));
}
export const useSaveBranchRoom = () => useMutation(adminSaveBranchRoom);
export const useDeleteBranchRoom = () => useMutation(adminDeleteBranchRoom);

export function useStructureBranches() {
  return useQuery('indoor:catalog:branches', () => listBranches({ includeInactive: true }));
}
