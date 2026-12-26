import { StyleSheet, View } from 'react-native';

import { doctorStage, quickDoctorAction } from '@/core/domain/appointment-rules';
import type { Appointment, AppointmentView } from '@/core/domain/types';
import { fmtDate, timeLabel } from '@/core/utils/format';
import { Spacing } from '@/shared/theme/theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { StatusBadge } from '@/shared/ui/misc';
import { PriorityBadge } from '@/shared/ui/priority-badge';
import { ThemedText } from '@/shared/ui/themed-text';

const QUICK_LABEL = { confirm: 'Xác nhận', check_in: 'Tiếp nhận', start: 'Bắt đầu khám' } as const;
export type QuickAction = keyof typeof QUICK_LABEL;

export const quickLabel = (action: QuickAction, a: Appointment) =>
  action === 'start' && a.awaiting_results_at ? 'Khám tiếp' : QUICK_LABEL[action];

/** Appointment row with the single next action (web: TodayView rows + QuickAction). */
export function DoctorAppointmentRow({
  view,
  otherOngoing,
  busy,
  turn,
  onOpen,
  onAction,
}: {
  view: AppointmentView;
  otherOngoing: boolean;
  busy: boolean;
  /** Place in today's call order. */
  turn?: number;
  onOpen: () => void;
  onAction: (action: QuickAction) => void;
}) {
  const { appointment: a, slot, patient } = view;
  const action = quickDoctorAction(a, slot, { now: new Date(), otherOngoing });
  const ongoing = a.status === 'confirmed' && !!a.started_at;
  return (
    <Card
      onPress={onOpen}
      style={styles.row}
      accessibilityLabel={`Lịch hẹn ${patient.full_name}`}
      footer={
        <View style={styles.actions}>
          <View style={styles.badges}>
            <StatusBadge stage={doctorStage(a)} />
            <PriorityBadge appointment={a} />
          </View>
          {action ? (
            <Button title={quickLabel(action, a)} size="sm" loading={busy} onPress={() => onAction(action)} />
          ) : (
            <Button title={ongoing ? 'Tiếp tục khám' : 'Xem chi tiết'} size="sm" variant="secondary" onPress={onOpen} />
          )}
        </View>
      }>
      <View style={styles.person}>
        {turn ? (
          <ThemedText type="number" themeColor="primary" accessibilityLabel={`Lượt ${turn}`}>
            {turn}
          </ThemedText>
        ) : null}
        <Avatar name={patient.full_name} url={patient.avatar_url} size={42} />
        <View style={styles.flex}>
          <ThemedText type="smallBold" numberOfLines={1}>
            {patient.full_name || 'Chưa cập nhật họ tên'}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {fmtDate(slot.slot_date)} · {timeLabel(slot.start_time)} · {a.reason || 'Chưa có lý do khám'}
          </ThemedText>
          {a.status === 'confirmed' && a.awaiting_results_at && a.awaiting_results_note ? (
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              Đang chờ: {a.awaiting_results_note}
            </ThemedText>
          ) : null}
        </View>
      </View>
    </Card>
  );
}

export function MetricCard({ title, value, hint }: { title: string; value: number; hint: string }) {
  return (
    <Card style={styles.metric}>
      <ThemedText type="small" themeColor="textSecondary">
        {title}
      </ThemedText>
      <ThemedText type="number">{value}</ThemedText>
      <ThemedText type="small" themeColor="textTertiary" numberOfLines={2}>
        {hint}
      </ThemedText>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.two + 2 },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  flex: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one, flexShrink: 1 },
  metric: { flexBasis: 150, flexGrow: 1, gap: 2 },
});
