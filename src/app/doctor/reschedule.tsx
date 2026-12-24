import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { TimeSlot } from '@/core/domain/types';
import { fmtDate, timeLabel } from '@/core/utils/format';
import { useDoctorMutation, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { canReschedule, freeSlotsFor } from '@/features/doctor/model/insights';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SlotPicker } from '@/shared/ui/slot-picker';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const label = (s: Pick<TimeSlot, 'slot_date' | 'start_time' | 'end_time'>) =>
  `${timeLabel(s.start_time)}–${timeLabel(s.end_time)} · ${fmtDate(s.slot_date)}`;

/** Web: doctor AppointmentDetailModal "Đổi lịch" — a reason is required. */
export default function DoctorRescheduleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const toast = useToast();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  const move = useDoctorMutation('doctorReschedule');
  const [slotId, setSlotId] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const view = data.appointments.find((v) => v.appointment.id === id);
  if (!view || !canReschedule(view.appointment)) {
    return (
      <Screen scroll>
        <EmptyState title="Không thể đổi lịch" description="Chỉ đổi được lịch chưa tiếp nhận và chưa bắt đầu khám." />
      </Screen>
    );
  }
  const target = slotId ? data.slots.find((s) => s.id === slotId) : undefined;

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <ThemedText type="small" themeColor="textSecondary">
          Bệnh nhân {view.patient.full_name} · hiện tại
        </ThemedText>
        <ThemedText type="heading">{label(view.slot)}</ThemedText>
        {target ? (
          <View style={styles.row}>
            <Icon name="arrow-forward" size={16} color="primary" />
            <ThemedText type="heading" themeColor="primary">
              {label(target)}
            </ThemedText>
          </View>
        ) : null}
      </Card>
      <Card>
        <SlotPicker
          slots={freeSlotsFor(data.slots)}
          value={slotId}
          onChange={setSlotId}
          excludeId={view.slot.id}
          emptyDescription="Bạn chưa có khung giờ trống nào. Hãy tạo thêm khung giờ ở tab Lịch làm việc."
        />
      </Card>
      <TextField
        label="Lý do đổi lịch"
        required
        multiline
        maxLength={500}
        value={reason}
        onChangeText={setReason}
        placeholder="Ví dụ: Bác sĩ có lịch hội chẩn đột xuất"
      />
      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button
          title="Lưu thay đổi"
          icon="checkmark"
          disabled={!slotId || !reason.trim()}
          loading={move.busy}
          style={styles.flex}
          onPress={async () => {
            const r = await move.run(view.appointment.id, slotId!, reason);
            if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
            toast({ tone: 'success', title: 'Đã đổi lịch hẹn', description: target ? `Sang ${label(target)}` : undefined });
            router.back();
          }}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 2 },
  flex: { flex: 1 },
});
