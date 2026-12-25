import {
  adminSetPatientDepositFlag,
  adminUpdateNoShowPolicy,
  getNoShowAnalyticsReport,
  getNoShowRiskDashboard,
} from '@/core/data/analytics-repository';
import type { AnalyticsFilter } from '@/core/domain/no-show-analytics';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';
import { useSession } from '@/shared/session/session';

export function useNoShowAnalytics(filter: AnalyticsFilter, page = 1) {
  const { user } = useSession();
  const id = user?.role === 'admin' ? user.id : null;
  const key = id
    ? `admin:noshow:${id}:${filter.preset}:${filter.from ?? ''}:${filter.to ?? ''}:${filter.branchId ?? ''}:${filter.doctorId ?? ''}:${filter.specialtyId ?? ''}:${page}`
    : null;
  return useQuery(key, () => getNoShowAnalyticsReport(id!, filter, { page, pageSize: 10 }));
}

export function useNoShowRiskDashboard() {
  const { user } = useSession();
  const id = user?.role === 'admin' ? user.id : null;
  return useQuery(id ? `admin:noshow-risk:${id}` : null, () => getNoShowRiskDashboard(id!));
}

export const useUpdateNoShowPolicy = () => useMutation(adminUpdateNoShowPolicy);
export const useSetPatientDepositFlag = () => useMutation(adminSetPatientDepositFlag);
