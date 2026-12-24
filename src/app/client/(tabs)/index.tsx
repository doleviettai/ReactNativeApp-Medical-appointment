import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { env } from '@/core/config/env';
import { fmtDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { useProfile } from '@/features/profile/hooks/use-profile';
import { PATIENT_STATUS_HELP, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Skeleton } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { StatusBadge } from '@/shared/ui/misc';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Patient home (web: /client), simplified for older and less experienced phone users:
 * a greeting, the next appointment in large print, and a few big, clearly labelled actions.
 * The web marketing blocks ("Vì sao nên đặt lịch…", 4 feature tiles) are intentionally left out.
 */
export default function ClientHomeScreen() {
  const theme = useTheme();
  const { user } = useSession();
  const { data: profile } = useProfile(user?.id ?? '');
  const { data: appointments, loading } = usePatientAppointments(user?.id);
  const upcoming = appointments ? nextAppointment(appointments) : null;
  const name = (profile?.full_name || user?.full_name || '').trim().split(' ').slice(-1)[0];

  return (
    <Screen scroll>
      <View style={styles.greeting}>
        <ThemedText type="title">Xin chào{name ? `, ${name}` : ''}!</ThemedText>
        <ThemedText themeColor="textSecondary">Bạn muốn làm gì hôm nay?</ThemedText>
      </View>

      {loading && !appointments ? (
        <Skeleton height={170} />
      ) : upcoming ? (
        <Card accent={theme.primary} style={styles.next} onPress={() => router.navigate('/client/appointments')} accessibilityLabel="Xem lịch hẹn sắp tới">
          <View style={styles.between}>
            <ThemedText type="heading" themeColor="primary">
              Lịch khám sắp tới
            </ThemedText>
            <StatusBadge status={upcoming.appointment.status} />
          </View>
          <ThemedText type="subtitle">
            {WEEKDAY_LONG[weekdayOf(upcoming.slot.slot_date)]}, {fmtDate(upcoming.slot.slot_date)}
          </ThemedText>
          <View style={styles.row}>
            <Icon name="time" size={24} color="primary" />
            <ThemedText type="number" themeColor="primary">
              {timeLabel(upcoming.slot.start_time)}
            </ThemedText>
          </View>
          <ThemedText>
            {upcoming.doctor.profile.full_name}
            {upcoming.doctor.specialty ? ` · ${upcoming.doctor.specialty.name}` : ''}
          </ThemedText>
          {upcoming.doctor.doctor.room ? <ThemedText>Phòng khám: {upcoming.doctor.doctor.room}</ThemedText> : null}
          <ThemedText type="small" themeColor="textSecondary">
            {PATIENT_STATUS_HELP[upcoming.appointment.status]}
          </ThemedText>
        </Card>
      ) : (
        <Card style={styles.next}>
          <ThemedText type="heading">Bạn chưa có lịch khám nào sắp tới</ThemedText>
          <ThemedText themeColor="textSecondary">Bấm nút “Đặt lịch khám” bên dưới để hẹn gặp bác sĩ.</ThemedText>
        </Card>
      )}

      <View style={styles.actions}>
        <BigAction
          icon="add-circle"
          tone="success"
          title="Đặt lịch khám"
          subtitle="Chọn bác sĩ, ngày và giờ khám"
          onPress={() => router.navigate('/client/booking')}
        />
        <BigAction
          icon="calendar"
          tone="primary"
          title="Xem lịch hẹn của tôi"
          subtitle="Xem giờ khám, hủy lịch nếu bận"
          onPress={() => router.navigate('/client/appointments')}
        />
        <BigAction
          icon="people"
          tone="purple"
          title="Xem danh sách bác sĩ"
          subtitle="Chuyên khoa, kinh nghiệm, giá khám"
          onPress={() => router.navigate('/client/doctors')}
        />
        {env.clinicPhone ? (
          <BigAction
            icon="call"
            tone="warning"
            title="Gọi phòng khám"
            subtitle={`Cần giúp đỡ? Gọi ${env.clinicPhone}`}
            onPress={() => Linking.openURL(`tel:${env.clinicPhone.replace(/\s/g, '')}`)}
          />
        ) : null}
      </View>

      <Button title="Xem các chuyên khoa" variant="ghost" icon="layers-outline" onPress={() => router.push('/client/specialties')} />
    </Screen>
  );
}

/** Full-width action row: large icon, one short title and one line of explanation (min 84pt tall). */
function BigAction({
  icon,
  tone,
  title,
  subtitle,
  onPress,
}: {
  icon: IconName;
  tone: Extract<ThemeColor, 'primary' | 'success' | 'warning' | 'purple'>;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const soft = { primary: theme.primarySoft, success: theme.successSoft, warning: theme.warningSoft, purple: theme.purpleSoft }[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { backgroundColor: theme.surface, borderColor: theme.border },
        pressed && { backgroundColor: soft, borderColor: theme[tone] },
      ]}>
      <View style={[styles.actionIcon, { backgroundColor: soft }]}>
        <Icon name={icon} size={32} color={tone} />
      </View>
      <View style={styles.flex}>
        <ThemedText type="subtitle">{title}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {subtitle}
        </ThemedText>
      </View>
      <Icon name="chevron-forward" size={24} color="textTertiary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  greeting: { gap: Spacing.one },
  next: { gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, flexWrap: 'wrap' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  actions: { gap: Spacing.three - 4 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 84,
    padding: Spacing.three,
    borderRadius: Radius.lg,
    borderWidth: 1.5,
  },
  actionIcon: { width: 56, height: 56, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, gap: 2 },
});
