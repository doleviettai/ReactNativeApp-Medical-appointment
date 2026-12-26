import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LATE_CHANGE_HOURS, patientReschedule } from '@/core/domain/appointment-rules';
import type { AppointmentView, TimeSlot } from '@/core/domain/types';
import { fmtDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { useDoctors, usePatientAppointments, useRescheduleAppointment, useUpcomingSlots } from '@/features/patient/hooks/use-patient';
import { reschedulableDoctors } from '@/features/patient/model/patient-selectors';
import { ERROR_MESSAGE, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SlotPicker } from '@/shared/ui/slot-picker';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const label = (s: TimeSlot) => `${timeLabel(s.start_time)}, ${WEEKDAY_LONG[weekdayOf(s.slot_date)]} ${fmtDate(s.slot_date)}`;

/** The patient moves their own appointment to another free time. */
export default function PatientRescheduleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const { data, error, reload } = usePatientAppointments(user?.id);
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const view = data.find((v) => v.appointment.id === id);
  const rule = view ? patientReschedule(view.appointment, view.slot) : null;
  if (!view || !rule?.allowed) {
    return (
      <Screen scroll>
        <EmptyState
          icon="calendar-clear-outline"
          title="Không thể tự đổi lịch này"
          description={
            rule && !rule.allowed && rule.reason === 'LIMIT'
              ? `Bạn đã đổi lịch 1 lần trong ${LATE_CHANGE_HOURS} giờ trước giờ khám. Vui lòng gọi phòng khám để được hỗ trợ.`
              : 'Lịch hẹn đã được tiếp nhận, đã qua giờ khám hoặc không còn hiệu lực.'
          }
          action={<Button title="Về lịch hẹn của tôi" onPress={() => router.navigate('/client/appointments')} />}
        />
      </Screen>
    );
  }
  return <Form key={view.appointment.id} view={view} late={rule.late} anyDoctor={rule.anyDoctor} />;
}

function Form({ view, late, anyDoctor }: { view: AppointmentView; late: boolean; anyDoctor: boolean }) {
  const { user } = useSession();
  const toast = useToast();
  const { isOnline } = useOffline();
  const move = useRescheduleAppointment();
  const { data: allDoctors } = useDoctors();
  const { appointment: a, doctor } = view;
  const choices = anyDoctor ? reschedulableDoctors(allDoctors ?? [], doctor) : [doctor];
  const [doctorId, setDoctorId] = useState(doctor.doctor.id);
  const [slotId, setSlotId] = useState<string | null>(null);
  const { data: slots, error, reload } = useUpcomingSlots(doctorId);
  const target = slots?.find((s) => s.id === slotId);
  const needsConfirmation = a.status === 'confirmed' && (a.payment_status ?? 'unpaid') === 'unpaid';

  async function submit() {
    if (!user || !slotId) return;
    if (!isOnline) return toast({ tone: 'error', ...ERROR_MESSAGE.OFFLINE_NOT_ALLOWED });
    const result = await move.run(user.id, a.id, slotId);
    if (!result.ok) {
      setSlotId(null);
      return toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    }
    toast({ tone: 'success', title: 'Đã đổi giờ khám', description: target ? `Giờ mới: ${label(target)}` : undefined });
    router.navigate('/client/appointments');
  }

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <ThemedText type="small" themeColor="textSecondary">
          Giờ khám hiện tại · {doctor.profile.full_name}
        </ThemedText>
        <ThemedText type="heading">{label(view.slot)}</ThemedText>
        {target ? (
          <View style={styles.row}>
            <Icon name="arrow-forward" size={18} color="primary" />
            <ThemedText type="heading" themeColor="primary" style={styles.flex}>
              {label(target)}
            </ThemedText>
          </View>
        ) : null}
      </Card>

      {anyDoctor ? (
        <Notice tone="info">Bác sĩ nghỉ đột xuất. Bạn có thể chọn giờ khác hoặc bác sĩ khác cùng chuyên khoa.</Notice>
      ) : late ? (
        <Notice tone="warning">{`Còn chưa tới ${LATE_CHANGE_HOURS} giờ là đến giờ khám. Bạn chỉ được đổi lịch này 1 lần.`}</Notice>
      ) : null}

      {choices.length > 1 ? (
        <View style={styles.gap}>
          <ThemedText type="label" themeColor="textSecondary">
            Chọn bác sĩ
          </ThemedText>
          <View style={styles.chips}>
            {choices.map((c) => (
              <FilterChip
                key={c.doctor.id}
                label={c.profile.full_name}
                selected={c.doctor.id === doctorId}
                onPress={() => {
                  setDoctorId(c.doctor.id);
                  setSlotId(null);
                }}
              />
            ))}
          </View>
        </View>
      ) : null}

      <Card>
        {slots ? (
          <SlotPicker
            key={doctorId}
            slots={slots}
            value={slotId}
            onChange={setSlotId}
            excludeId={view.slot.id}
            emptyDescription="Bác sĩ chưa mở thêm khung giờ. Vui lòng gọi phòng khám để được hỗ trợ."
          />
        ) : error ? (
          <ErrorState onRetry={reload} />
        ) : (
          <SkeletonList count={2} height={80} />
        )}
      </Card>

      {needsConfirmation ? (
        <ThemedText type="small" themeColor="textSecondary">
          Sau khi đổi, phòng khám sẽ xác nhận lại giờ mới cho bạn.
        </ThemedText>
      ) : null}
      <Button title="Đổi sang giờ này" icon="checkmark" size="lg" fullWidth disabled={!target} loading={move.busy} onPress={submit} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  flex: { flex: 1 },
});
