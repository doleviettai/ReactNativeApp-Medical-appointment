import {
  bookAppointment,
  cancelByPatient,
  getDoctor,
  listDoctors,
  listPatientAppointments,
  listSlots,
  listSpecialties,
} from '@/core/data/clinic-repository';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export const useSpecialties = () => useQuery('specialties', listSpecialties);

export const useDoctors = () => useQuery('doctors', listDoctors);

export const useDoctor = (doctorId: string | undefined) =>
  useQuery(doctorId ? `doctor:${doctorId}` : null, () => getDoctor(doctorId!));

export const useSlots = (doctorId: string | undefined, date: string) =>
  useQuery(doctorId ? `slots:${doctorId}:${date}` : null, () => listSlots(doctorId!, date));

export const usePatientAppointments = (userId: string | undefined) =>
  useQuery(userId ? `patient-appointments:${userId}` : null, () => listPatientAppointments(userId!));

export const useBookAppointment = () => useMutation(bookAppointment);
export const useCancelAppointment = () => useMutation(cancelByPatient);
