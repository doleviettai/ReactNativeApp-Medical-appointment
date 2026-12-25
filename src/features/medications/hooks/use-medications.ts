import {
  doctorCreateFollowUp,
  doctorCreatePrescription,
  doctorUpdateOrCancelPrescription,
  listPatientMedicationsAndFollowUps,
  patientBookFollowUp,
  patientUpdateReminderStatus,
} from '@/core/data/medication-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export function usePatientMedications(userId: string | undefined) {
  return useQuery(
    userId ? `patient:medications:${userId}` : null,
    () => listPatientMedicationsAndFollowUps(userId!),
  );
}

export const useUpdateReminderStatus = () => useMutation(patientUpdateReminderStatus);
export const useBookFollowUp = () => useMutation(patientBookFollowUp);
export const useCreatePrescription = () => useMutation(doctorCreatePrescription);
export const useUpdateOrCancelPrescription = () => useMutation(doctorUpdateOrCancelPrescription);
export const useCreateFollowUp = () => useMutation(doctorCreateFollowUp);
