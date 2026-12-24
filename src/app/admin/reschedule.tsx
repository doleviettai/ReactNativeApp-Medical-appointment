import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { fmtDate, timeLabel } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { adminActions, freeSlotsOf } from '@/features/admin/model/admin-selectors';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SlotPicker } from '@/shared/ui/slot-picker';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: admin RescheduleModal. Only free future slots of the same doctor are offered. */
export default function AdminRescheduleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const move = useAdminAction('adminReschedule');
  const [slotId, setSlotId] = useState<string | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const view = data.appointments.find((v) => v.appointment.id === id);
  if (!view || !adminActions(view).reschedule) {
    return (
      <Screen scroll>
        <EmptyState title="Không thể đổi lịch" description="Lịch hẹn không còn ở trạng thái cho phép đổi lịch." />
      </Screen>
    );
  }
  const target = slotId ? data.slots.find((s) => s.id === slotId) : undefined;
  const label = (s: { slot_date: string; start_time: string; end_time: string }) =>
    `${timeLabel(s.start_time)}–${timeLabel(s.end_time)} · ${fmtDate(s.slot_date)}`;

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <ThemedText type="small" themeColor="textSecondary">
          Hiện tại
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
        <ThemedText type="small" themeColor="textSecondary">
          Chỉ hiển thị khung giờ trống của {view.doctor.profile.full_name}.
        </ThemedText>
      </Card>
      <Card>
        <SlotPicker slots={freeSlotsOf(data, view.doctor.doctor.id)} value={slotId} onChange={setSlotId} excludeId={view.slot.id} />
      </Card>
      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={() => router.back()} style={styles.flex} />
        <Button
          title="Lưu thay đổi"
          icon="checkmark"
          disabled={!slotId}
          loading={move.busy}
          style={styles.flex}
          onPress={async () => {
            const r = await move.run(view.appointment.id, slotId!);
            if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
            toast({ tone: 'success', title: `Đã đổi lịch #${view.appointment.id}`, description: target ? `Sang ${label(target)}` : undefined });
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
