import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { canPatientCancel, mustReselect, patientReschedule } from '@/core/domain/appointment-rules';
import { isHeld } from '@/core/domain/payment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { fmtDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { QueueCard } from '@/features/patient/ui/queue-card';
import { PATIENT_HELD_HELP, PATIENT_STATUS_HELP, STATUS_META, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { Radius, Spacing, statusPalette } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Icon, type IconName } from '@/shared/ui/icon';
import { Divider, StatusBadge } from '@/shared/ui/misc';
import { QrCheckinCard } from '@/shared/ui/qr-checkin-card';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Calm medical appointment ticket in "Lịch hẹn của tôi":
 * status pill + time highlight strip → doctor & room → plain guidance → navigation / QR → cancel.
 */
export function PatientAppointmentCard({
  view,
  onCancel,
  payment,
  isOffline = false,
}: {
  view: AppointmentView;
  onCancel: () => void;
  /** Fee, services and refunds of this visit. */
  payment: ReactNode;
  isOffline?: boolean;
}) {
  const theme = useTheme();
  const { appointment: a, slot, doctor } = view;
  const meta = STATUS_META[a.status];
  const palette = statusPalette(theme, meta.tone);
  const isUpcoming = a.status === 'confirmed' || a.status === 'pending';
  const arrived = isUpcoming && !!a.checked_in_at;
  const reselect = mustReselect(a, slot);
  const change = patientReschedule(a, slot);
  const openReschedule = () => router.push({ pathname: '/client/reschedule', params: { id: a.id } });

  return (
    <Card style={styles.card} accent={palette.dot}>
      <View style={styles.top}>
        <StatusBadge status={a.status} />
        <ThemedText type="caption" themeColor="textTertiary" selectable style={styles.tabular}>
          Mã #{a.id}
        </ThemedText>
      </View>

      {/* Date & Time Highlight Block */}
      <View style={[styles.scheduleBox, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
        <View style={styles.timeRow}>
          <Icon name="time-outline" size={20} color="primary" />
          <ThemedText type="number" themeColor="primary">
            {timeLabel(slot.start_time)}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            – {timeLabel(slot.end_time)}
          </ThemedText>
        </View>
        <ThemedText type="heading">
          {WEEKDAY_LONG[weekdayOf(slot.slot_date)]}, {fmtDate(slot.slot_date)}
        </ThemedText>
      </View>

      {/* Doctor & Clinical Details */}
      <View style={styles.doctorRow}>
        <Avatar name={doctor.profile.full_name} url={doctor.profile.avatar_url} size={44} />
        <View style={styles.flex}>
          <ThemedText type="heading">{doctor.profile.full_name}</ThemedText>
          {doctor.specialty ? (
            <ThemedText type="small" themeColor="textSecondary">
              {doctor.specialty.name}
            </ThemedText>
          ) : null}
        </View>
      </View>

      <View style={styles.metaList}>
        {doctor.doctor.room ? <Line icon="location-outline" text={`Phòng khám ${doctor.doctor.room}`} /> : null}
      </View>

      {/* Plain status guidance */}
      {arrived ? (
        <QueueCard view={view} />
      ) : (
        <View style={[styles.help, { backgroundColor: palette.bg }]}>
          <ThemedText type="small" style={{ color: palette.text }}>
            {isHeld(a) ? PATIENT_HELD_HELP : PATIENT_STATUS_HELP[a.status]}
          </ThemedText>
        </View>
      )}

      {payment}

      {isUpcoming && !arrived && !isHeld(a) ? (
        <View style={styles.upcomingBlock}>
          <Button
            title="Dẫn đường đến phòng khám"
            icon="navigate"
            onPress={() =>
              router.push({
                pathname: '/client/navigate',
                params: {
                  branchId: a.branch_id ?? doctor.doctor.branch_id ?? 'b1',
                  appointmentId: a.id,
                },
              })
            }
            fullWidth
          />
          <Button
            title="Tìm phòng bên trong bệnh viện (2D/3D)"
            icon="compass-outline"
            variant="secondary"
            onPress={() =>
              router.push({
                pathname: '/client/indoor-nav',
                params: {
                  branchId: a.branch_id ?? doctor.doctor.branch_id ?? 'b1',
                  appointmentId: a.id,
                },
              })
            }
            fullWidth
          />
          <QrCheckinCard appointment={a} slot={slot} isOffline={isOffline} />
        </View>
      ) : null}

      {reselect ? (
        <>
          <Quote label="Cần chọn lại lịch" text="Bác sĩ nghỉ đột xuất. Vui lòng chọn giờ khám mới." tone="danger" />
          <Button title="Chọn giờ khám mới" icon="calendar-outline" size="lg" onPress={openReschedule} fullWidth />
        </>
      ) : null}

      {a.reason ? <Quote label="Triệu chứng / lý do" text={a.reason} /> : null}
      {a.doctor_note ? <Quote label="Lời dặn của bác sĩ" text={a.doctor_note} tone="success" /> : null}
      {a.status === 'cancelled' && a.cancel_reason ? <Quote label="Lý do hủy" text={a.cancel_reason} tone="danger" /> : null}

      {canPatientCancel(a) ? (
        <>
          <Divider />
          {change.allowed && !reselect ? (
            <Button title="Đổi giờ khám" variant="secondary" icon="swap-horizontal" onPress={openReschedule} fullWidth />
          ) : !change.allowed && change.reason === 'LIMIT' ? (
            <ThemedText type="small" themeColor="textSecondary">
              Bạn đã đổi lịch sát giờ 1 lần. Muốn đổi nữa, vui lòng gọi phòng khám.
            </ThemedText>
          ) : null}
          <Button
            title="Hủy lịch hẹn này"
            variant="ghost"
            icon="close-circle-outline"
            onPress={onCancel}
            fullWidth
          />
        </>
      ) : null}
    </Card>
  );
}

function Line({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.row}>
      <Icon name={icon} size={17} color="textTertiary" />
      <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
        {text}
      </ThemedText>
    </View>
  );
}

function Quote({ label, text, tone }: { label: string; text: string; tone?: 'success' | 'danger' }) {
  const theme = useTheme();
  const bg = tone === 'success' ? theme.successSoft : tone === 'danger' ? theme.dangerSoft : theme.surfaceSubtle;
  const fg = tone === 'success' ? 'successText' : tone === 'danger' ? 'dangerText' : 'textSecondary';
  return (
    <View style={[styles.quote, { backgroundColor: bg }]}>
      <ThemedText type="caption" themeColor={fg} style={styles.quoteLabel}>
        {label}
      </ThemedText>
      <ThemedText type="small">{text}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.sm },
  scheduleBox: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: Spacing.md,
    gap: Spacing.xs,
  },
  timeRow: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm },
  doctorRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  metaList: { gap: Spacing.xs + 2 },
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  help: { borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.md },
  upcomingBlock: { gap: Spacing.md },
  quote: { gap: Spacing.xs, padding: Spacing.md, borderRadius: Radius.md, borderCurve: 'continuous' },
  quoteLabel: { fontWeight: '700' },
});
