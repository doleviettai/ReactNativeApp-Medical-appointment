import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { assertOnlineForCheckIn } from '@/core/data/offline-repository';
import { allowedDoctorActions, doctorStage } from '@/core/domain/appointment-rules';
import type { AppointmentEvent, AppointmentView, DoctorAction, DoctorCard, ServiceOrder, TimeSlot } from '@/core/domain/types';
import { errorCode } from '@/core/errors';
import { addDays, ageOf, clinicDate, fmtDate, timeLabel } from '@/core/utils/format';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { useDoctorAction, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { StaffServiceOrders } from '@/features/billing/ui/service-orders';
import { ArrivalDialog } from '@/features/check-in/ui/arrival-dialog';
import { canReschedule } from '@/features/doctor/model/insights';
import { hasOtherOngoing } from '@/features/doctor/model/workspace';
import { useCreateFollowUp, useCreatePrescription } from '@/features/medications/hooks/use-medications';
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
import { PaymentBadge } from '@/shared/ui/payment-badge';
import { PriorityBadge } from '@/shared/ui/priority-badge';
import { Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: AppointmentDetailModal (a full screen on mobile). */
export default function DoctorAppointmentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const { isOnline, doctorBundle } = useOffline();
  const { data, loading, error, reload } = useDoctorWorkspace(user?.id);

  const fallbackView = !isOnline && doctorBundle ? doctorBundle.todayAppointments.find((v) => v.appointment.id === id) : undefined;
  const view = data?.appointments.find((v) => v.appointment.id === id) ?? fallbackView;

  if (loading && !data && !fallbackView) {
    return (
      <Screen scroll>
        <SkeletonList count={3} height={140} />
      </Screen>
    );
  }
  if ((error && !fallbackView) || !view || !user) {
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
      me={data?.me ?? view.doctor}
      all={data?.appointments ?? doctorBundle?.todayAppointments ?? [view]}
      orders={(data?.orders ?? []).filter((o) => o.appointment_id === view.appointment.id)}
      slots={data?.slots ?? doctorBundle?.todaySlots ?? [view.slot]}
      events={(data?.events ?? []).filter((e) => e.appointment_id === view.appointment.id)}
      userId={user.id}
    />
  );
}

type Panel = Extract<DoctorAction, 'complete' | 'cancel' | 'no_show' | 'await_results'>;

function Detail({
  view,
  me,
  all,
  slots,
  orders,
  events,
  userId,
}: {
  view: AppointmentView;
  me: DoctorCard;
  all: AppointmentView[];
  slots: TimeSlot[];
  orders: ServiceOrder[];
  events: AppointmentEvent[];
  userId: string;
}) {
  const theme = useTheme();
  const toast = useToast();
  const { isOnline } = useOffline();
  const action = useDoctorAction(userId);
  const createRx = useCreatePrescription();
  const createFollowUp = useCreateFollowUp();
  const { appointment: a, slot, patient } = view;
  const [note, setNote] = useState(a.doctor_note);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [reason, setReason] = useState('');
  const [arrival, setArrival] = useState<'check-in' | 'priority' | null>(null);
  const [rxDiagnosis, setRxDiagnosis] = useState('');
  const [rxMedName, setRxMedName] = useState('');
  const [rxDosage, setRxDosage] = useState('1 viên/lần');
  const [rxTimes, setRxTimes] = useState('08:00, 12:00, 20:00');
  const [rxDays, setRxDays] = useState('5');
  const [followUpDate, setFollowUpDate] = useState(addDays(clinicDate(), 7));
  const [followUpReason, setFollowUpReason] = useState('');

  const canOrder = a.status === 'confirmed' && (!!a.started_at || !!a.awaiting_results_at);
  const runningServices = orders.filter((o) => o.status === 'accepted');
  const servicesOpen = orders.some((o) => o.status === 'proposed' || o.status === 'accepted');
  const feeUnpaid = a.fee_vnd !== 0 && a.payment_status !== 'paid';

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
    if (!isOnline) {
      try {
        assertOnlineForCheckIn(false);
      } catch (err) {
        toast({ tone: 'error', ...ERROR_MESSAGE[errorCode(err)] });
      }
      return;
    }
    const result = await action.run(a.id, act, input);
    if (result.ok) {
      if (success) toast({ tone: 'success', title: success });
      setPanel(null);
      setReason('');
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    }
  }

  function openAwaitResults() {
    setReason(runningServices.map((o) => o.name).join(', ').slice(0, 200));
    setPanel('await_results');
  }

  const panelText: Record<Panel, { title: string; message: string; tone: 'primary' | 'danger' }> = {
    complete: {
      title: 'Hoàn thành ca khám?',
      message: 'Ghi chú hiện tại sẽ được lưu cùng kết quả hoàn thành. Cần có kết luận trước khi xác nhận.',
      tone: 'primary',
    },
    await_results: {
      title: 'Tạm dừng để chờ kết quả?',
      message: 'Bạn có thể khám người khác trong lúc chờ. Ghi chú hiện tại sẽ được lưu.',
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
        <View style={styles.actions}>
          <StatusBadge stage={doctorStage(a)} />
          <PriorityBadge appointment={a} />
          <PaymentBadge appointment={a} />
        </View>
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

      {canOrder || orders.length ? (
        <Card style={styles.gap}>
          <ThemedText type="heading">Dịch vụ kỹ thuật</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {a.priority === 'emergency' ? 'Cấp cứu: được làm trước, thu tiền sau.' : 'Bệnh nhân đồng ý và trả tiền trước khi làm.'}
          </ThemedText>
          <StaffServiceOrders appointment={a} orders={orders} />
          {canOrder ? (
            <Button
              title="Chỉ định dịch vụ"
              icon="add"
              variant={orders.length ? 'secondary' : 'primary'}
              disabled={!isOnline}
              onPress={() => router.push({ pathname: '/doctor/order-services', params: { id: a.id } })}
            />
          ) : null}
        </Card>
      ) : null}

      <Card style={styles.gap}>
        <ThemedText type="heading">Xử lý lịch hẹn</ThemedText>
        <View style={styles.actions}>
          {allowed.confirm ? <Button title="Xác nhận lịch" disabled={busy} onPress={() => run('confirm', undefined, 'Đã xác nhận lịch hẹn.')} /> : null}
          {allowed.check_in ? (
            <Button title="Tiếp nhận bệnh nhân" disabled={busy} onPress={() => (isOnline ? setArrival('check-in') : run('check_in'))} />
          ) : null}
          {allowed.start || allowed.startBlocked ? (
            <Button
              title={a.awaiting_results_at ? 'Có kết quả, khám tiếp' : 'Bắt đầu khám'}
              disabled={busy || allowed.startBlocked}
              onPress={() => run('start', undefined, a.awaiting_results_at ? 'Đã tiếp tục ca khám.' : 'Đã bắt đầu khám.')}
            />
          ) : null}
          {allowed.await_results ? (
            <Button title="Chờ kết quả" icon="hourglass-outline" variant="secondary" disabled={busy} onPress={openAwaitResults} />
          ) : null}
          {allowed.start || allowed.startBlocked ? (
            <Button title="Đổi ưu tiên" icon="flag-outline" variant="secondary" disabled={busy || !isOnline} onPress={() => setArrival('priority')} />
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
        {doctorStage(a) === 'awaiting_results' ? (
          <Notice tone="info">{`Đang chờ kết quả${a.awaiting_results_note ? `: ${a.awaiting_results_note}` : ''}.`}</Notice>
        ) : null}
        {allowed.startBlocked ? (
          <Notice tone="warning">Bạn đang khám một bệnh nhân khác. Hoàn thành ca đó hoặc chuyển sang “Chờ kết quả” trước.</Notice>
        ) : null}
        {finished ? (
          <ThemedText type="small" themeColor="textSecondary">
            Lịch đã kết thúc. Ghi chú vẫn có thể cập nhật.
          </ThemedText>
        ) : null}
      </Card>

      {a.status === 'confirmed' || a.status === 'completed' ? (
        <>
          <Card style={styles.gap}>
            <ThemedText type="heading">Kê đơn thuốc & Tạo nhắc uống thuốc</ThemedText>
            <TextField label="Chẩn đoán" value={rxDiagnosis} onChangeText={setRxDiagnosis} placeholder="Ví dụ: Viêm họng cấp" />
            <TextField label="Tên thuốc & hàm lượng" value={rxMedName} onChangeText={setRxMedName} placeholder="Ví dụ: Paracetamol 500mg" />
            <TextField label="Liều dùng" value={rxDosage} onChangeText={setRxDosage} placeholder="1 viên/lần" />
            <TextField
              label="Khung giờ uống (HH:mm, cách nhau bằng dấu phẩy)"
              value={rxTimes}
              onChangeText={setRxTimes}
              placeholder="08:00, 12:00, 20:00"
            />
            <TextField label="Số ngày uống" value={rxDays} onChangeText={setRxDays} keyboardType="number-pad" placeholder="5" />
            <Button
              title="Lưu đơn thuốc & Tạo lịch nhắc"
              icon="medkit-outline"
              loading={createRx.busy}
              disabled={!rxMedName.trim() || !rxDiagnosis.trim() || !rxTimes.trim()}
              onPress={async () => {
                if (!isOnline) {
                  toast({ tone: 'error', ...ERROR_MESSAGE.OFFLINE_NOT_ALLOWED });
                  return;
                }
                const times = rxTimes
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean);
                const hhmmRe = /^([01]\d|2[0-3]):([0-5]\d)$/;
                if (times.length === 0 || times.some((t) => !hhmmRe.test(t))) {
                  toast({ tone: 'error', title: 'Khung giờ uống không hợp lệ', description: 'Nhập dạng HH:mm, ví dụ: 08:00, 12:00, 20:00.' });
                  return;
                }
                if (!rxDosage.trim()) {
                  toast({ tone: 'error', title: 'Thiếu liều dùng', description: 'Vui lòng nhập liều dùng cho thuốc.' });
                  return;
                }
                const days = Number(rxDays.trim());
                if (!Number.isInteger(days) || days < 1 || days > 365) {
                  toast({ tone: 'error', title: 'Số ngày uống không hợp lệ', description: 'Nhập số nguyên từ 1 đến 365 ngày.' });
                  return;
                }
                const res = await createRx.run(userId, {
                  appointmentId: a.id,
                  diagnosis: rxDiagnosis,
                  instructions: note || 'Uống đúng giờ theo chỉ định bác sĩ.',
                  items: [
                    {
                      medication_name: rxMedName,
                      strength: '',
                      dosage: rxDosage,
                      intake_times: times,
                      duration_days: days,
                      instructions: 'Uống sau ăn',
                    },
                  ],
                });
                if (res.ok) {
                  toast({
                    tone: 'success',
                    title: 'Đã kê đơn thuốc',
                    description: `Tự động tạo ${res.value.reminders.length} lịch nhắc uống thuốc cho bệnh nhân.`,
                  });
                  setRxMedName('');
                } else {
                  toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
                }
              }}
            />
          </Card>

          <Card style={styles.gap}>
            <ThemedText type="heading">Hẹn lịch tái khám (Nhắc trước 3 ngày)</ThemedText>
            <TextField
              label="Ngày tái khám (YYYY-MM-DD)"
              value={followUpDate}
              onChangeText={setFollowUpDate}
              placeholder="2026-12-31"
            />
            <TextField
              label="Nội dung tái khám"
              value={followUpReason}
              onChangeText={setFollowUpReason}
              placeholder="Ví dụ: Đọc kết quả xét nghiệm, kiểm tra huyết áp"
            />
            <Button
              title="Tạo nhắc lịch tái khám"
              icon="calendar-outline"
              variant="secondary"
              loading={createFollowUp.busy}
              disabled={!/^\d{4}-\d{2}-\d{2}$/.test(followUpDate.trim()) || !followUpReason.trim()}
              onPress={async () => {
                if (!isOnline) {
                  toast({ tone: 'error', ...ERROR_MESSAGE.OFFLINE_NOT_ALLOWED });
                  return;
                }
                const fDate = followUpDate.trim();
                const parsedFDate = new Date(`${fDate}T00:00:00Z`);
                if (Number.isNaN(parsedFDate.getTime()) || parsedFDate.toISOString().slice(0, 10) !== fDate) {
                  toast({ tone: 'error', title: 'Ngày tái khám không hợp lệ', description: 'Vui lòng nhập đúng ngày dương lịch dạng YYYY-MM-DD.' });
                  return;
                }
                const res = await createFollowUp.run(userId, {
                  appointmentId: a.id,
                  recommendedDate: fDate,
                  reason: followUpReason,
                });
                if (res.ok) {
                  toast({
                    tone: 'success',
                    title: 'Đã tạo lịch tái khám',
                    description: `Hệ thống sẽ nhắc bệnh nhân từ ngày ${fmtDate(res.value.reminder_date)}.`,
                  });
                  setFollowUpReason('');
                } else {
                  toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
                }
              }}
            />
          </Card>
        </>
      ) : null}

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
          confirmDisabled={(panel === 'complete' && (!note.trim() || servicesOpen)) || (panel === 'cancel' && !reason.trim())}
          onClose={() => {
            setPanel(null);
            setReason('');
          }}
          onConfirm={() =>
            run(
              panel,
              panel === 'complete' ? { note } : panel === 'cancel' ? { reason } : panel === 'await_results' ? { reason, note } : undefined,
              { complete: 'Đã hoàn thành ca khám.', cancel: 'Đã hủy lịch hẹn.', no_show: 'Đã đánh dấu vắng mặt.', await_results: 'Đã chuyển sang chờ kết quả.' }[panel],
            )
          }>
          {panel === 'cancel' ? (
            <TextField label="Lý do (bắt buộc)" multiline value={reason} onChangeText={setReason} maxLength={1000} />
          ) : null}
          {panel === 'await_results' ? (
            <TextField
              label="Đang chờ gì? (bệnh nhân sẽ thấy)"
              placeholder="Ví dụ: Xét nghiệm máu, X-quang phổi"
              value={reason}
              onChangeText={setReason}
              maxLength={200}
            />
          ) : null}
          {panel === 'complete' && servicesOpen ? (
            <Notice tone="warning" title={ERROR_MESSAGE.SERVICES_OPEN.title}>
              {ERROR_MESSAGE.SERVICES_OPEN.description}
            </Notice>
          ) : null}
          {panel === 'complete' && feeUnpaid ? <Notice tone="info">Phí khám chưa trả đủ. Nhắc bệnh nhân ra quầy thu ngân.</Notice> : null}
          {panel === 'complete' && !note.trim() ? <Notice tone="warning">Nhập ghi chú/kết luận khám trước khi hoàn thành.</Notice> : null}
        </ConfirmDialog>
      ) : null}
      {arrival ? <ArrivalDialog key={arrival} view={view} mode={arrival} onClose={() => setArrival(null)} /> : null}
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
