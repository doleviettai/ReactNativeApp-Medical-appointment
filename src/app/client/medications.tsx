import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { listSlots } from '@/core/data/clinic-repository';
import { isSlotBookable } from '@/core/domain/appointment-rules';
import { nextUpcomingReminder } from '@/core/domain/medication-rules';
import type { FollowUp, MedicationReminder, MedicationReminderStatus, TimeSlot } from '@/core/domain/types';
import { fmtDate, timeLabel } from '@/core/utils/format';
import {
  useBookFollowUp,
  usePatientMedications,
  useUpdateReminderStatus,
} from '@/features/medications/hooks/use-medications';
import { useReminderNotificationSetting } from '@/features/medications/hooks/use-reminder-notifications';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { REMINDERS_NEED_OPEN_APP, requestExactReminders } from '@/shared/platform/local-notifications';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { Screen } from '@/shared/ui/screen';
import { SyncStatusBanner } from '@/shared/ui/sync-status-banner';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const REMINDER_STATUS_LABEL: Record<MedicationReminderStatus, string> = {
  pending: 'Chờ uống',
  taken: 'Đã uống',
  missed: 'Bỏ lỡ',
  paused: 'Tạm dừng',
  cancelled: 'Đã hủy',
};

export default function ClientMedicationsScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { isOnline, syncing, lastSyncedAt, patientBundle, enqueueMutation } = useOffline();
  const { data } = usePatientMedications(user?.id);
  const updateMut = useUpdateReminderStatus();
  const bookFollowUpMut = useBookFollowUp();

  const alarms = useReminderNotificationSetting(user?.id);
  const [denied, setDenied] = useState(false);
  const [bookingFollowUp, setBookingFollowUp] = useState<FollowUp | null>(null);
  const [availableSlots, setAvailableSlots] = useState<TimeSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');
  const [localStatusOverride, setLocalStatusOverride] = useState<
    Record<string, { status: MedicationReminderStatus; syncEpoch: string | null }>
  >({});

  const prescriptions = !isOnline && patientBundle ? patientBundle.latestPrescriptions : (data?.prescriptions ?? []);
  const reminders: MedicationReminder[] = useMemo(() => {
    const raw = !isOnline && patientBundle ? patientBundle.reminders : (data?.reminders ?? []);
    // Apply optimistic offline overrides only while offline/syncing AND matching the current sync epoch
    // so overrides from a prior offline session never re-apply after a newer server sync.
    if (isOnline && !syncing) return raw;
    return raw.map((r) => {
      const ov = localStatusOverride[r.id];
      return ov && ov.syncEpoch === lastSyncedAt ? { ...r, status: ov.status } : r;
    });
  }, [isOnline, syncing, lastSyncedAt, patientBundle, data?.reminders, localStatusOverride]);

  const followUps = !isOnline && patientBundle ? patientBundle.followUps : (data?.followUps ?? []);
  const nextDose = useMemo(() => nextUpcomingReminder(reminders), [reminders]);

  async function toggleNotifications() {
    if (alarms.enabled) {
      await alarms.disable();
      toast({ tone: 'info', title: 'Đã tắt nhắc uống thuốc trên thiết bị này' });
      return;
    }
    const result = await alarms.enable(reminders);
    if (result.state === 'granted') {
      toast({
        tone: 'success',
        title: 'Đã bật nhắc uống thuốc',
        description: result.scheduled ? `Đã đặt ${result.scheduled} lần nhắc sắp tới.` : 'Khi có liều thuốc sắp tới, thiết bị sẽ nhắc bạn.',
      });
      setDenied(false);
    } else if (result.state === 'denied') {
      setDenied(true);
    } else if (result.state === 'error') {
      toast({ tone: 'error', title: 'Chưa bật được nhắc uống thuốc', description: 'Vui lòng thử lại. Bạn vẫn xem được lịch uống thuốc tại đây.' });
    } else {
      toast({ tone: 'info', title: 'Trình duyệt này không hỗ trợ thông báo' });
    }
  }

  async function handleReminderAction(
    reminder: MedicationReminder,
    status: Extract<MedicationReminderStatus, 'taken' | 'missed' | 'paused' | 'pending'>,
  ) {
    if (!user) return;
    if (!isOnline) {
      if (status === 'pending') {
        toast({ tone: 'error', ...ERROR_MESSAGE.OFFLINE_NOT_ALLOWED });
        return;
      }
      setLocalStatusOverride((prev) => ({ ...prev, [reminder.id]: { status, syncEpoch: lastSyncedAt } }));
      const type =
        status === 'taken'
          ? 'medication_mark_taken'
          : status === 'missed'
            ? 'medication_mark_missed'
            : 'medication_pause';
      await enqueueMutation({
        idempotencyKey: `med-${reminder.id}-${status}-${new Date().toISOString().slice(0, 16)}`,
        type,
        payload: {
          reminderId: reminder.id,
          takenAt: new Date().toISOString(),
          expectedUpdatedAt: reminder.updated_at,
        },
      });
      toast({
        tone: 'info',
        title: `Đã lưu cục bộ: ${REMINDER_STATUS_LABEL[status]}`,
        description: 'Trạng thái sẽ tự đồng bộ lên máy chủ khi có Internet.',
      });
      return;
    }

    const res = await updateMut.run(user.id, reminder.id, status);
    if (res.ok) {
      setLocalStatusOverride((prev) => {
        const next = { ...prev };
        delete next[reminder.id];
        return next;
      });
      toast({ tone: 'success', title: `Đã cập nhật: ${REMINDER_STATUS_LABEL[status]}` });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  async function openFollowUpBooking(fu: FollowUp) {
    if (!isOnline) {
      toast({ tone: 'error', ...ERROR_MESSAGE.OFFLINE_NOT_ALLOWED });
      return;
    }
    setBookingFollowUp(fu);
    setSelectedSlotId('');
    const slots = await listSlots(fu.doctor_id, fu.recommended_date);
    const free = slots.filter((s) => isSlotBookable(s));
    setAvailableSlots(free);
    setSelectedSlotId(free[0]?.id ?? '');
  }

  async function confirmBookFollowUp() {
    if (!user || !bookingFollowUp || !selectedSlotId) return;
    const res = await bookFollowUpMut.run(user.id, bookingFollowUp.id, selectedSlotId);
    if (res.ok) {
      toast({
        tone: 'success',
        title: 'Đã đặt lịch tái khám thành công',
        description: `Mã lịch hẹn #${res.value.appointment.appointment.id}. Lời nhắc đặt lịch đã được tắt.`,
      });
      setBookingFollowUp(null);
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  const pendingFollowUps = followUps.filter((f) => f.status === 'pending');

  return (
    <Screen scroll>
      <SyncStatusBanner />

      {nextDose ? (
        <Card accent={theme.primary} style={styles.gap}>
          <ThemedText type="label" themeColor="primary">
            Liều uống tiếp theo
          </ThemedText>
          <ThemedText type="subtitle">
            {nextDose.medication_name} · {nextDose.dosage}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Lúc {nextDose.scheduled_time} ngày {fmtDate(nextDose.scheduled_date)} ({nextDose.timezone})
          </ThemedText>
          <View style={styles.wrap}>
            <Button
              title="Đã uống"
              size="sm"
              variant="success"
              icon="checkmark-circle-outline"
              onPress={() => handleReminderAction(nextDose, 'taken')}
            />
            <Button
              title="Bỏ lỡ"
              size="sm"
              variant="secondary"
              onPress={() => handleReminderAction(nextDose, 'missed')}
            />
            <Button
              title="Tạm dừng"
              size="sm"
              variant="ghost"
              onPress={() => handleReminderAction(nextDose, 'paused')}
            />
          </View>
        </Card>
      ) : null}

      <Card style={styles.gap}>
        <View style={styles.between}>
          <View style={styles.flex}>
            <ThemedText type="heading">Thông báo nhắc uống thuốc</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Hệ thống không tự đánh dấu “Đã uống” khi thông báo hiển thị; bạn cần xác nhận thủ công.
            </ThemedText>
          </View>
          <Button
            title={alarms.enabled ? 'Tắt nhắc' : 'Bật nhắc'}
            size="sm"
            variant="secondary"
            icon={alarms.enabled ? 'notifications-off-outline' : 'notifications-outline'}
            onPress={toggleNotifications}
          />
        </View>
        {REMINDERS_NEED_OPEN_APP ? (
          <Notice tone="info">Trên trình duyệt, lời nhắc chỉ hiện khi trang này đang mở. Dùng ứng dụng trên điện thoại để được nhắc cả khi đã đóng ứng dụng.</Notice>
        ) : null}
        {alarms.enabled && !alarms.exact ? (
          <Notice tone="warning" title="Lời nhắc có thể đến trễ">
            <ThemedText type="small">Hãy bật quyền “Báo thức và lời nhắc” cho ứng dụng để được nhắc đúng giờ.</ThemedText>
            <Button title="Mở cài đặt" size="sm" variant="secondary" icon="settings-outline" onPress={() => void requestExactReminders()} />
          </Notice>
        ) : null}
        {denied ? (
          <Notice tone="warning">Quyền thông báo đang bị tắt trên thiết bị. Bạn vẫn có thể xem lịch tại đây.</Notice>
        ) : null}
      </Card>

      {pendingFollowUps.length > 0 ? (
        <Card accent={theme.warning} style={styles.gap}>
          <ThemedText type="heading">Nhắc lịch tái khám ({pendingFollowUps.length})</ThemedText>
          {pendingFollowUps.map((fu) => (
            <View key={fu.id} style={[styles.followUpBox, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="smallBold">
                Ngày hẹn tái khám: {fmtDate(fu.recommended_date)}
              </ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                Nhắc trước 3 ngày từ {fmtDate(fu.reminder_date)} · {fu.reason}
              </ThemedText>
              <Button
                title="Chọn khung giờ & Đặt lịch tái khám"
                size="sm"
                icon="calendar-outline"
                onPress={() => openFollowUpBooking(fu)}
              />
            </View>
          ))}
        </Card>
      ) : null}

      <Card style={styles.gap}>
        <ThemedText type="heading">Lịch nhắc uống thuốc ({reminders.length})</ThemedText>
        {reminders.length === 0 ? (
          <EmptyState
            icon="medical-outline"
            title="Chưa có lịch nhắc uống thuốc"
            description="Khi bác sĩ kê đơn có khung giờ uống cụ thể, hệ thống sẽ tự tạo lịch nhắc."
          />
        ) : (
          [...reminders]
            .sort((a, b) => {
              const pa = a.status === 'pending' ? 0 : 1;
              const pb = b.status === 'pending' ? 0 : 1;
              if (pa !== pb) return pa - pb;
              return `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(`${b.scheduled_date} ${b.scheduled_time}`);
            })
            .slice(0, 20)
            .map((r, i) => (
            <View key={r.id} style={styles.gapSm}>
              {i > 0 ? <Divider /> : null}
              <View style={styles.between}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">
                    {r.scheduled_time} · {fmtDate(r.scheduled_date)} — {r.medication_name}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {r.dosage} · Trạng thái: {REMINDER_STATUS_LABEL[r.status]}
                  </ThemedText>
                </View>
                {r.status === 'pending' ? (
                  <View style={styles.wrap}>
                    <Button
                      title="Đã uống"
                      size="sm"
                      variant="success"
                      onPress={() => handleReminderAction(r, 'taken')}
                    />
                    <Button
                      title="Bỏ lỡ"
                      size="sm"
                      variant="ghost"
                      onPress={() => handleReminderAction(r, 'missed')}
                    />
                  </View>
                ) : r.status === 'paused' ? (
                  <Button
                    title="Khôi phục"
                    size="sm"
                    variant="secondary"
                    onPress={() => handleReminderAction(r, 'pending')}
                  />
                ) : null}
              </View>
            </View>
          ))
        )}
      </Card>

      <Card style={styles.gap}>
        <ThemedText type="heading">Đơn thuốc của bác sĩ (chỉ đọc)</ThemedText>
        {prescriptions.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title="Chưa có đơn thuốc nào"
            description="Đơn thuốc sau mỗi lần khám hoàn tất sẽ hiển thị tại đây."
          />
        ) : (
          prescriptions.map((rx) => (
            <View key={rx.id} style={[styles.rxCard, { borderColor: theme.border }]}>
              <View style={styles.between}>
                <ThemedText type="smallBold">Đơn #{rx.id} (v{rx.version})</ThemedText>
                <ThemedText type="caption" themeColor={rx.status === 'active' ? 'success' : 'danger'}>
                  {rx.status === 'active' ? 'Đang hiệu lực' : rx.status === 'cancelled' ? 'Đã hủy' : 'Đã điều chỉnh'}
                </ThemedText>
              </View>
              <ThemedText type="small">Chẩn đoán: {rx.diagnosis}</ThemedText>
              {rx.instructions ? (
                <ThemedText type="caption" themeColor="textSecondary">
                  Dặn dò: {rx.instructions}
                </ThemedText>
              ) : null}
              {rx.items.map((item) => (
                <View key={item.id} style={[styles.rxItem, { backgroundColor: theme.backgroundElement }]}>
                  <ThemedText type="smallBold">
                    {item.medication_name} {item.strength}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {item.dosage} · {item.times_per_day} lần/ngày ({item.intake_times.join(', ')}) · {item.duration_days} ngày
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textTertiary">
                    Từ {fmtDate(item.start_date)} đến {fmtDate(item.end_date)} · {item.instructions}
                  </ThemedText>
                </View>
              ))}
            </View>
          ))
        )}
      </Card>

      <ConfirmDialog
        open={!!bookingFollowUp}
        title="Xác nhận đặt lịch tái khám"
        message={
          bookingFollowUp
            ? `Chọn khung giờ trống ngày ${fmtDate(bookingFollowUp.recommended_date)} và xác nhận để đặt lịch.`
            : undefined
        }
        confirmLabel="Xác nhận đặt lịch"
        confirmDisabled={!selectedSlotId}
        loading={bookFollowUpMut.busy}
        onClose={() => setBookingFollowUp(null)}
        onConfirm={confirmBookFollowUp}>
        {availableSlots.length === 0 ? (
          <Notice tone="warning">
            Không còn khung giờ trống vào ngày này. Bạn có thể vào mục Đặt lịch để chọn ngày khác.
          </Notice>
        ) : (
          <View style={styles.wrap}>
            {availableSlots.slice(0, 8).map((s) => (
              <FilterChip
                key={s.id}
                label={timeLabel(s.start_time)}
                selected={selectedSlotId === s.id}
                onPress={() => setSelectedSlotId(s.id)}
              />
            ))}
          </View>
        )}
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  gapSm: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  flex: { flex: 1 },
  followUpBox: { padding: Spacing.md, borderRadius: Radius.md, borderCurve: 'continuous', gap: Spacing.sm },
  rxCard: { borderWidth: 1, borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.md, gap: Spacing.sm },
  rxItem: { padding: Spacing.sm + 2, borderRadius: Radius.sm, borderCurve: 'continuous', gap: 2 },
});
