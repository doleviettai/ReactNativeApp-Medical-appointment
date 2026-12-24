import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ageOf, fmtDate, fmtDateTime, fmtShortDate, fmtVND, timeLabel, weekdayOf } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { adminActions, isFinal } from '@/features/admin/model/admin-selectors';
import { CancelDialog, DetailRow, PersonLink, Section } from '@/features/admin/ui/admin-parts';
import { ERROR_MESSAGE, GENDER_LABEL, WEEKDAY_MINI } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { EventTimeline } from '@/shared/ui/event-timeline';
import { StatusBadge } from '@/shared/ui/misc';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Dialog = 'cancel' | 'complete' | 'no_show' | null;

/** Web: admin AppointmentDrawer (a full screen on mobile). */
export default function AdminAppointmentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const confirm = useAdminAction('adminConfirm');
  const cancel = useAdminAction('adminCancel');
  const complete = useAdminAction('adminComplete');
  const noShow = useAdminAction('adminNoShow');
  const [dialog, setDialog] = useState<Dialog>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={3} />;
  const view = data.appointments.find((v) => v.appointment.id === id);
  if (!view) {
    return (
      <Screen scroll>
        <EmptyState
          title="Không tìm thấy lịch hẹn"
          action={<Button title="Về danh sách" variant="secondary" size="sm" onPress={() => router.back()} />}
        />
      </Screen>
    );
  }

  const { appointment: a, slot, patient, doctor } = view;
  const can = adminActions(view);
  const busy = confirm.busy || cancel.busy || complete.busy || noShow.busy;
  const age = ageOf(patient.date_of_birth);
  const slotById = new Map(data.slots.map((s) => [s.id, s]));
  const slotLabel = (slotId: string | null) => {
    const s = slotId ? slotById.get(slotId) : undefined;
    return s ? `${fmtShortDate(s.slot_date)} ${timeLabel(s.start_time)}` : '—';
  };

  async function done(r: { ok: true } | { ok: false; code: keyof typeof ERROR_MESSAGE }, title: string) {
    if (r.ok) {
      toast({ tone: 'success', title });
      setDialog(null);
    } else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
  }

  return (
    <Screen scroll>
      <Stack.Screen options={{ title: `Lịch hẹn #${a.id}` }} />

      <Card style={styles.gap}>
        <View style={styles.between}>
          <ThemedText type="subtitle">Lịch hẹn #{a.id}</ThemedText>
          <StatusBadge status={a.status} />
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          {doctor.specialty?.name ?? '—'} · {doctor.doctor.room || '—'}
        </ThemedText>
        <View style={styles.schedule}>
          {[
            ['Ngày', `${WEEKDAY_MINI[weekdayOf(slot.slot_date)]}, ${fmtDate(slot.slot_date)}`],
            ['Giờ', `${timeLabel(slot.start_time)}–${timeLabel(slot.end_time)}`],
            ['Phòng', doctor.doctor.room || '—'],
          ].map(([label, value]) => (
            <View key={label} style={[styles.box, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="small" themeColor="textSecondary">
                {label}
              </ThemedText>
              <ThemedText type="smallBold">{value}</ThemedText>
            </View>
          ))}
        </View>
      </Card>

      <Section title="Bệnh nhân">
        <PersonLink
          name={patient.full_name}
          url={patient.avatar_url}
          lines={[
            `${patient.phone || '—'} · ${GENDER_LABEL[patient.gender]}${age !== null ? ` · ${age} tuổi` : ''}`,
            ...(patient.email ? [patient.email] : []),
          ]}
          onPress={() => router.push({ pathname: '/admin/patient/[id]', params: { id: patient.id } })}
        />
      </Section>
      <Section title="Bác sĩ">
        <PersonLink
          name={doctor.profile.full_name}
          url={doctor.profile.avatar_url}
          lines={[`${doctor.specialty?.name ?? '—'} · Phí khám ${fmtVND(doctor.doctor.consultation_fee)}`]}
          onPress={() => router.push({ pathname: '/admin/doctor/[id]', params: { id: doctor.doctor.id } })}
        />
      </Section>

      <Section title="Thông tin">
        <DetailRow label="Lý do khám" value={a.reason || '—'} />
        <DetailRow label="Ghi chú bác sĩ" value={a.doctor_note || 'Chưa có ghi chú'} tone={a.doctor_note ? undefined : 'muted'} />
        {a.status === 'cancelled' || a.cancel_reason ? <DetailRow label="Lý do hủy" value={a.cancel_reason || '—'} tone="danger" /> : null}
        <DetailRow label="Ngày tạo" value={fmtDateTime(a.created_at)} />
        <DetailRow label="Cập nhật lần cuối" value={fmtDateTime(a.updated_at)} />
      </Section>

      <Section title="Tiến trình trạng thái">
        <EventTimeline events={data.events.filter((e) => e.appointment_id === a.id)} slotLabel={slotLabel} />
      </Section>

      <Section title="Xử lý lịch hẹn">
        {isFinal(a.status) ? (
          <Notice tone="info">Lịch hẹn đã ở trạng thái cuối, chỉ có thể xem.</Notice>
        ) : (
          <View style={styles.actions}>
            {can.confirm ? (
              <Button
                title="Xác nhận"
                icon="checkmark"
                variant="success"
                loading={confirm.busy}
                disabled={busy}
                onPress={async () => done(await confirm.run([a.id]), `Đã xác nhận lịch hẹn #${a.id}`)}
              />
            ) : null}
            {can.complete ? <Button title="Hoàn thành" icon="checkmark-circle-outline" disabled={busy} onPress={() => setDialog('complete')} /> : null}
            {can.noShow ? <Button title="Vắng mặt" icon="person-remove-outline" variant="secondary" disabled={busy} onPress={() => setDialog('no_show')} /> : null}
            {can.reschedule ? (
              <Button
                title="Đổi lịch"
                icon="swap-horizontal"
                variant="secondary"
                disabled={busy}
                onPress={() => router.push({ pathname: '/admin/reschedule', params: { id: a.id } })}
              />
            ) : null}
            {can.cancel ? <Button title="Hủy lịch" icon="close-circle-outline" variant="danger" disabled={busy} onPress={() => setDialog('cancel')} /> : null}
          </View>
        )}
      </Section>

      <CancelDialog
        view={dialog === 'cancel' ? view : null}
        busy={cancel.busy}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => done(await cancel.run(a.id, reason), `Đã hủy lịch hẹn #${a.id}`)}
      />
      <ConfirmDialog
        open={dialog === 'complete'}
        title="Đánh dấu hoàn thành"
        message={`Xác nhận bệnh nhân ${patient.full_name} đã khám xong lịch #${a.id}?`}
        confirmLabel="Hoàn thành"
        loading={complete.busy}
        onClose={() => setDialog(null)}
        onConfirm={async () => done(await complete.run(a.id), `Lịch hẹn #${a.id} đã hoàn thành`)}
      />
      <ConfirmDialog
        open={dialog === 'no_show'}
        tone="danger"
        title="Đánh dấu vắng mặt"
        message={`Bệnh nhân ${patient.full_name} không đến khám? Thao tác này không thể hoàn tác.`}
        confirmLabel="Đánh dấu vắng mặt"
        loading={noShow.busy}
        onClose={() => setDialog(null)}
        onConfirm={async () => done(await noShow.run(a.id), `Đã đánh dấu vắng mặt #${a.id}`)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.two + 2 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  schedule: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  box: { flexGrow: 1, flexBasis: 90, borderRadius: Radius.md, padding: Spacing.two + 2, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
