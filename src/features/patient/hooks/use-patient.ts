import {
  bookAppointment,
  cancelByPatient,
  getDoctor,
  listDoctors,
  listPatientAppointments,
  listSlots,
  listSpecialties,
  listUpcomingSlots,
  rescheduleByPatient,
} from '@/core/data/clinic-repository';
import { getMyQueue } from '@/core/data/check-in-repository';
import { isSlotBookable } from '@/core/domain/appointment-rules';
import { addDays, clinicDate } from '@/core/utils/format';
import { useMutation } from '@/shared/hooks/use-mutation';
import { useQuery } from '@/shared/hooks/use-query';

export type DoctorAvailability = {
  status: 'today' | 'tomorrow' | 'other';
  todayCount: number;
  tomorrowCount: number;
};

export const useSpecialties = () => useQuery('specialties', listSpecialties);

export const useDoctors = () => useQuery('doctors', listDoctors);

export const useDoctor = (doctorId: string | undefined) =>
  useQuery(doctorId ? `doctor:${doctorId}` : null, () => getDoctor(doctorId!));

export const useSlots = (doctorId: string | undefined, date: string) =>
  useQuery(doctorId ? `slots:${doctorId}:${date}` : null, () => listSlots(doctorId!, date));

/** Queries today's and tomorrow's bookable slots for a list of doctors (read-only availability status). */
export const useDoctorsAvailability = (doctorIds: readonly string[]) => {
  const key = doctorIds.length > 0 ? `doctors-availability:${doctorIds.join(',')}` : null;
  return useQuery(key, async () => {
    const today = clinicDate();
    const tomorrow = addDays(today, 1);
    const now = new Date();
    const entries = await Promise.all(
      doctorIds.map(async (id): Promise<[string, DoctorAvailability]> => {
        const [todaySlots, tomorrowSlots] = await Promise.all([listSlots(id, today), listSlots(id, tomorrow)]);
        const todayCount = todaySlots.filter((s) => isSlotBookable(s, now)).length;
        const tomorrowCount = tomorrowSlots.filter((s) => isSlotBookable(s, now)).length;
        const status: DoctorAvailability['status'] =
          todayCount > 0 ? 'today' : tomorrowCount > 0 ? 'tomorrow' : 'other';
        return [id, { status, todayCount, tomorrowCount }];
      }),
    );
    return Object.fromEntries(entries) as Record<string, DoctorAvailability>;
  });
};

export const usePatientAppointments = (userId: string | undefined) =>
  useQuery(userId ? `patient-appointments:${userId}` : null, () => listPatientAppointments(userId!));

export const useBookAppointment = () => useMutation(bookAppointment);
export const useCancelAppointment = () => useMutation(cancelByPatient);
export const useRescheduleAppointment = () => useMutation(rescheduleByPatient);

export const useUpcomingSlots = (doctorId: string) => useQuery(`upcoming-slots:${doctorId}`, () => listUpcomingSlots([doctorId]));

/** Place in today's queue; pass `userId = undefined` when the patient is not waiting. */
export const useMyQueue = (userId: string | undefined, appointmentId: string) =>
  useQuery(userId ? `my-queue:${userId}:${appointmentId}` : null, () => getMyQueue(userId!, appointmentId));
