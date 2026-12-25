import {
  createDoctorAbsence,
  executeBulkReschedule,
  listDoctorAbsences,
  previewDoctorAbsence,
  reopenDoctorAbsence,
} from '@/core/data/absence-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';
import { useSession } from '@/shared/session/session';

export function useDoctorAbsences() {
  const { user } = useSession();
  const id = user?.role === 'admin' ? user.id : null;
  return useQuery(id ? `admin:absences:${id}` : null, () => listDoctorAbsences(id!));
}

export const usePreviewDoctorAbsence = () => useMutation(previewDoctorAbsence);
export const useCreateDoctorAbsence = () => useMutation(createDoctorAbsence);
export const useReopenDoctorAbsence = () => useMutation(reopenDoctorAbsence);
export const useExecuteBulkReschedule = () => useMutation(executeBulkReschedule);
