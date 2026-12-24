import { StyleSheet, View } from 'react-native';

import { canPatientCancel } from '@/core/domain/appointment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { fmtDate, fmtVND, timeLabel, weekdayOf } from '@/core/utils/format';
import { PATIENT_STATUS_HELP, STATUS_META, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Icon, type IconName } from '@/shared/ui/icon';
import { Divider, StatusBadge } from '@/shared/ui/misc';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Card in "Lịch hẹn của tôi": when (large) → who/where → what the status means → notes.
 * Booking code and timestamps are kept small at the bottom; they matter mostly to staff.
 */
export function PatientAppointmentCard({ view, onCancel }: { view: AppointmentView; onCancel: () => void }) {
  const { appointment: a, slot, doctor } = view;
  const meta = STATUS_META[a.status];
  return (
    <Card style={styles.card} accent={meta.color}>
      <View style={styles.top}>
        <StatusBadge status={a.status} />
      </View>
      <View>
        <ThemedText type="subtitle">
          {WEEKDAY_LONG[weekdayOf(slot.slot_date)]}, {fmtDate(slot.slot_date)}
        </ThemedText>
        <View style={styles.row}>
          <Icon name="time" size={22} color="primary" />
          <ThemedText type="number" themeColor="primary">
            {timeLabel(slot.start_time)}
          </ThemedText>
          <ThemedText themeColor="textSecondary">đến {timeLabel(slot.end_time)}</ThemedText>
        </View>
      </View>

      <View style={styles.lines}>
        <Line icon="person-outline" text={doctor.profile.full_name} strong />
        {doctor.specialty ? <Line icon="medkit-outline" text={doctor.specialty.name} /> : null}
        {doctor.doctor.room ? <Line icon="location-outline" text={`Phòng khám ${doctor.doctor.room}`} /> : null}
        <Line icon="cash-outline" text={`Giá khám ${fmtVND(doctor.doctor.consultation_fee)}`} />
      </View>

      <View style={[styles.help, { backgroundColor: meta.bg }]}>
        <ThemedText style={{ color: meta.text }}>{PATIENT_STATUS_HELP[a.status]}</ThemedText>
      </View>

      {a.reason ? <Quote label="Bạn đã ghi:" text={a.reason} /> : null}
      {a.doctor_note ? <Quote label="Bác sĩ dặn:" text={a.doctor_note} tone="success" /> : null}
      {a.status === 'cancelled' && a.cancel_reason ? <Quote label="Lý do hủy:" text={a.cancel_reason} tone="danger" /> : null}

      {canPatientCancel(a) ? (
        <>
          <Divider />
          <Button title="Hủy lịch hẹn này" variant="secondary" icon="close-circle-outline" onPress={onCancel} fullWidth />
        </>
      ) : null}
      <ThemedText type="small" themeColor="textTertiary">
        Mã lịch hẹn #{a.id}
      </ThemedText>
    </Card>
  );
}

function Line({ icon, text, strong }: { icon: IconName; text: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Icon name={icon} size={20} color="textSecondary" />
      <ThemedText type={strong ? 'heading' : 'default'} style={styles.flex}>
        {text}
      </ThemedText>
    </View>
  );
}

function Quote({ label, text, tone }: { label: string; text: string; tone?: 'success' | 'danger' }) {
  const theme = useTheme();
  const bg = tone === 'success' ? theme.successSoft : tone === 'danger' ? theme.dangerSoft : theme.backgroundElement;
  return (
    <View style={[styles.quote, { backgroundColor: bg }]}>
      <ThemedText type="smallBold" themeColor={tone ?? 'textSecondary'}>
        {label}
      </ThemedText>
      <ThemedText>{text}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.three },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  lines: { gap: Spacing.one + 2 },
  flex: { flex: 1 },
  help: { borderRadius: Radius.md, padding: Spacing.three - 4 },
  quote: { gap: 2, padding: Spacing.three - 4, borderRadius: Radius.md },
});
