import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { allowedDoctorActions, doctorStage } from '@/core/domain/appointment-rules';
import type { AppointmentEvent, AppointmentView, DoctorAction, DoctorCard, TimeSlot } from '@/core/domain/types';
import { ageOf, fmtDate, timeLabel } from '@/core/utils/format';
import { useSession } from '@/shared/session/session';
import { useDoctorAction, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { canReschedule } from '@/features/doctor/model/insights';
import { hasOtherOngoing } from '@/features/doctor/model/workspace';
import { ERROR_MESSAGE, GENDER_LABEL } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EventTimeline } from '@/shared/ui/event-timeline';
import { ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { StatusBadge } from '@/shared/ui/misc';
import { Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: AppointmentDetailModal (a full screen on mobile). */
export default function DoctorAppointmentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const { data, loading, error, reload } = useDoctorWorkspace(user?.id);

  if (loading && !data) {
    return (
      <Screen scroll>
        <SkeletonList count={3} height={140} />
      </Screen>
    );
  }
  const view = data?.appointments.find((v) => v.appointment.id === id);
  if (error || !data || !view) {
    return (
      <Screen scroll>
        <ErrorState onRetry={reload} description="Không tải đủ dữ liệu lịch hẹn. Vui lòng tải lại danh sách." />
      </Screen>
    );
  }
  // `key` resets the note draft when navigating to another appointment.
  return (
    <Detail
      key={view.appointment.id}
      view={view}
      me={data.me}
      all={data.appointments}
      slots={data.slots}
      events={data.events.filter((e) => e.appointment_id === view.appointment.id)}
      userId={user!.id}
    />
  );
}

type Panel = Extract<DoctorAction, 'complete' | 'cancel' | 'no_show'>;

function Detail({
  view,
  me,
  all,
  slots,
  events,
  userId,
}: {
  view: AppointmentView;
  me: DoctorCard;
  all: AppointmentView[];
  slots: TimeSlot[];
  events: AppointmentEvent[];
  userId: string;
}) {
  const theme = useTheme();
  const toast = useToast();
  const action = useDoctorAction(userId);
  const { appointment: a, slot, patient } = view;
  const [note, setNote] = useState(a.doctor_note);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [reason, setReason] = useState('');

  const busy = action.pendingId !== null;
  const dirty = note !== a.doctor_note;
  const allowed = allowedDoctorActions(a, slot, { now: new Date(), otherOngoing: hasOtherOngoing(all, a.id) });
  const finished = ['completed', 'cancelled', 'no_show'].includes(a.status);
  const age = ageOf(patient.date_of_birth);
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const slotLabel = (slotId: string | null) => {
    const s = slotId ? slotById.get(slotId) : undefined;
    return s ? `${fmtDate(s.slot_date).slice(0, 5)} ${timeLabel(s.start_time)}` : '—';
  };

  async function run(act: DoctorAction, input?: { note?: string; reason?: string }, success?: string) {
    const result = await action.run(a.id, act, input);
    if (result.ok) {
      if (success) toast({ tone: 'success', title: success });
      setPanel(null);
      setReason('');
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    }
  }

  const panelText: Record<Panel, { title: string; message: string; tone: 'primary' | 'danger' }> = {
    complete: {
      title: 'Hoàn thành ca khám?',
      message: 'Ghi chú hiện tại sẽ được lưu cùng kết quả hoàn thành. Cần có kết luận trước khi xác nhận.',
      tone: 'primary',
    },
    cancel: { title: 'Hủy lịch hẹn?', message: 'Khung giờ sẽ được mở lại cho bệnh nhân khác.', tone: 'danger' },
    no_show: {
      title: 'Xác nhận bệnh nhân vắng mặt?',
      message: 'Chỉ xác nhận sau khi kiểm tra bệnh nhân chưa đến phòng khám.',
      tone: 'danger',
    },
  };

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: `Lịch hẹn #${a.id}` }} />

      <Card style={styles.gap}>
        <View style={styles.rowBetween}>
          <View style={styles.person}>
            <Avatar name={patient.full_name} url={patient.avatar_url} size={56} />
            <View style={styles.flex}>
              <ThemedText type="subtitle">{patient.full_name || 'Chưa cập nhật họ tên'}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {GENDER_LABEL[patient.gender]} · {age ?? '—'} tuổi
              </ThemedText>
              {patient.phone ? (
                <ThemedText type="link" onPress={() => Linking.openURL('tel:' + patient.phone)}>
                  {patient.phone}
                </ThemedText>
              ) : (
                <ThemedText type="small" themeColor="textTertiary">
                  Chưa có số điện thoại
                </ThemedText>
              )}
            </View>
          </View>
        </View>
        <StatusBadge stage={doctorStage(a)} />
        <View style={styles.schedule}>
          {[
            ['Ngày khám', fmtDate(slot.slot_date)],
            ['Giờ khám', `${timeLabel(slot.start_time)}–${timeLabel(slot.end_time)}`],
            ['Phòng khám', me.doctor.room || 'Chưa bố trí'],
          ].map(([label, value]) => (
            <View key={label} style={[styles.scheduleItem, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="small" themeColor="textSecondary">
                {label}
              </ThemedText>
              <ThemedText type="smallBold">{value}</ThemedText>
            </View>
          ))}
        </View>
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Lý do khám</ThemedText>
        <ThemedText>{a.reason || 'Chưa cung cấp lý do khám.'}</ThemedText>
        {a.cancel_reason ? <Notice tone="warning">{`Lý do hủy: ${a.cancel_reason}`}</Notice> : null}
      </Card>

      <Card style={styles.gap}>
        <View style={styles.rowBetween}>
          <ThemedText type="heading">Ghi chú / Kết luận khám</ThemedText>
          <ThemedText type="small" themeColor="textTertiary">
            {note.length}/10000
          </ThemedText>
        </View>
        <TextField
          multiline
          value={note}
          onChangeText={setNote}
          editable={!busy}
          maxLength={10000}
          placeholder="Ghi nhận thăm khám, kết luận và hướng dẫn theo dõi…"
          style={styles.note}
          accessibilityLabel="Ghi chú và kết luận khám"
        />
        <View style={styles.rowBetween}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
            {dirty ? 'Có thay đổi chưa lưu' : 'Đã đồng bộ với hồ sơ'}
          </ThemedText>
          <Button
            title="Lưu ghi chú"
            icon="checkmark"
            size="sm"
            disabled={busy || !dirty}
            onPress={() => run('save_note', { note }, 'Đã lưu ghi chú.')}
          />
        </View>
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Xử lý lịch hẹn</ThemedText>
        <View style={styles.actions}>
          {allowed.confirm ? <Button title="Xác nhận lịch" disabled={busy} onPress={() => run('confirm', undefined, 'Đã xác nhận lịch hẹn.')} /> : null}
          {allowed.check_in ? (
            <Button title="Tiếp nhận bệnh nhân" disabled={busy} onPress={() => run('check_in', undefined, 'Đã tiếp nhận bệnh nhân.')} />
          ) : null}
          {allowed.start || allowed.startBlocked ? (
            <Button title="Bắt đầu khám" disabled={busy || allowed.startBlocked} onPress={() => run('start', undefined, 'Đã bắt đầu khám.')} />
          ) : null}
          {allowed.complete ? <Button title="Hoàn thành khám" variant="success" disabled={busy} onPress={() => setPanel('complete')} /> : null}
          {allowed.no_show ? <Button title="Đánh dấu vắng" variant="secondary" disabled={busy} onPress={() => setPanel('no_show')} /> : null}
          {canReschedule(a) ? (
            <Button
              title="Đổi lịch"
              icon="swap-horizontal"
              variant="secondary"
              disabled={busy}
              onPress={() => router.push({ pathname: '/doctor/reschedule', params: { id: a.id } })}
            />
          ) : null}
          {allowed.cancel ? <Button title="Hủy lịch" variant="danger" disabled={busy} onPress={() => setPanel('cancel')} /> : null}
        </View>
        {allowed.startBlocked ? (
          <Notice tone="warning">Bạn đang khám một bệnh nhân khác. Hoàn thành ca đó trước khi bắt đầu ca mới.</Notice>
        ) : null}
        {finished ? (
          <ThemedText type="small" themeColor="textSecondary">
            Lịch đã kết thúc. Ghi chú vẫn có thể cập nhật.
          </ThemedText>
        ) : null}
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Nhật ký</ThemedText>
        <EventTimeline events={events} slotLabel={slotLabel} />
      </Card>

      {panel ? (
        <ConfirmDialog
          open
          title={panelText[panel].title}
          message={panelText[panel].message}
          tone={panelText[panel].tone}
          loading={busy}
          confirmDisabled={(panel === 'complete' && !note.trim()) || (panel === 'cancel' && !reason.trim())}
          onClose={() => setPanel(null)}
          onConfirm={() =>
            run(
              panel,
              panel === 'complete' ? { note } : panel === 'cancel' ? { reason } : undefined,
              panel === 'complete' ? 'Đã hoàn thành ca khám.' : panel === 'cancel' ? 'Đã hủy lịch hẹn.' : 'Đã đánh dấu vắng mặt.',
            )
          }>
          {panel === 'cancel' ? (
            <TextField label="Lý do (bắt buộc)" multiline value={reason} onChangeText={setReason} maxLength={1000} />
          ) : null}
          {panel === 'complete' && !note.trim() ? <Notice tone="warning">Nhập ghi chú/kết luận khám trước khi hoàn thành.</Notice> : null}
        </ConfirmDialog>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  gap: { gap: Spacing.three },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, flex: 1 },
  schedule: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  scheduleItem: { flexGrow: 1, flexBasis: 100, borderRadius: Radius.md, padding: Spacing.two + 2, gap: 2 },
  note: { minHeight: 140 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
