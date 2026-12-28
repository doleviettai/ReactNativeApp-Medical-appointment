import { router } from 'expo-router';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { env } from '@/core/config/env';
import { isHeld } from '@/core/domain/payment-rules';
import { fmtDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { BillingAlert } from '@/features/billing/ui/billing-alert';
import { useBranches } from '@/features/branches/hooks/use-branches';
import { usePatientMedications } from '@/features/medications/hooks/use-medications';
import { usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { nextAppointment } from '@/features/patient/model/patient-selectors';
import { QueueCard } from '@/features/patient/ui/queue-card';
import { useProfile } from '@/features/profile/hooks/use-profile';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { PATIENT_HELD_HELP, PATIENT_STATUS_HELP, STATUS_META, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing, statusPalette, type StatusTone } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ErrorState, Skeleton } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { StatusBadge } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { Screen } from '@/shared/ui/screen';
import { SyncStatusBanner } from '@/shared/ui/sync-status-banner';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Patient home (web: /client):
 * - Mobile (< 768px): 1-column vertical layout with large touch targets.
 * - Desktop (>= 1024px): full-width 1280px workspace — top greeting + sync row,
 *   60/40 main split (upcoming appointment + booking CTA on left, follow-up & support on right),
 *   and 4-column horizontal quick-service grid.
 */
export default function ClientHomeScreen() {
  const theme = useTheme();
  const { isDesktop } = useResponsiveLayout();
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();
  const { data: profile } = useProfile(user?.id ?? '');
  const { data: appointments, loading, error, reload } = usePatientAppointments(user?.id);
  const { data: medsData } = usePatientMedications(user?.id);
  const { data: liveBranches } = useBranches();

  const effectiveAppointments = !isOnline && patientBundle ? patientBundle.upcomingAppointments : appointments;
  const effectiveBranches = !isOnline && patientBundle ? patientBundle.branches : (liveBranches ?? []);
  const upcoming = effectiveAppointments ? nextAppointment(effectiveAppointments) : null;
  const upcomingBranch = upcoming
    ? effectiveBranches.find((b) => b.id === (upcoming.appointment.branch_id ?? upcoming.doctor.doctor.branch_id)) ?? null
    : null;
  const pendingFollowUp = (!isOnline && patientBundle ? patientBundle.followUps : (medsData?.followUps ?? [])).find(
    (f) => f.status === 'pending',
  );
  const name = (profile?.full_name || user?.full_name || '').trim().split(' ').slice(-1)[0];

  const upcomingSection = loading && !appointments ? (
    <Skeleton height={180} radius={Radius.md} />
  ) : error && !effectiveAppointments ? (
    <ErrorState onRetry={reload} description="Không tải được lịch khám sắp tới." />
  ) : upcoming ? (
    <Card
      accent={statusPalette(theme, STATUS_META[upcoming.appointment.status].tone).dot}
      style={styles.upcomingCard}
      onPress={() => router.navigate('/client/appointments')}
      accessibilityLabel="Xem chi tiết lịch khám sắp tới">
      <View style={styles.rowBetween}>
        <ThemedText type="label" themeColor="primary">
          Lịch khám sắp tới
        </ThemedText>
        <StatusBadge status={upcoming.appointment.status} />
      </View>

      <View style={[styles.scheduleStrip, { backgroundColor: theme.surfaceSubtle, borderColor: theme.borderSubtle }]}>
        <View style={styles.timeRow}>
          <Icon name="time-outline" size={20} color="primary" />
          <ThemedText type="number" themeColor="primary">
            {timeLabel(upcoming.slot.start_time)}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            – {timeLabel(upcoming.slot.end_time)}
          </ThemedText>
        </View>
        <ThemedText type="heading">
          {WEEKDAY_LONG[weekdayOf(upcoming.slot.slot_date)]}, {fmtDate(upcoming.slot.slot_date)}
        </ThemedText>
      </View>

      <View style={styles.doctorRow}>
        <Avatar name={upcoming.doctor.profile.full_name} url={upcoming.doctor.profile.avatar_url} size={42} />
        <View style={styles.flex}>
          <ThemedText type="heading" numberOfLines={1}>
            {upcoming.doctor.profile.full_name}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {[upcoming.doctor.specialty?.name, upcoming.doctor.doctor.room ? `Phòng ${upcoming.doctor.doctor.room}` : null]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
        </View>
        <Icon name="chevron-forward" size={20} color="textTertiary" />
      </View>

      {upcoming.appointment.checked_in_at ? (
        <QueueCard view={upcoming} />
      ) : (
        <ThemedText type="small" themeColor="textSecondary">
          {isHeld(upcoming.appointment) ? PATIENT_HELD_HELP : PATIENT_STATUS_HELP[upcoming.appointment.status]}
        </ThemedText>
      )}
      {upcomingBranch ? (
        <View style={[styles.scheduleStrip, { backgroundColor: theme.primarySoft, borderColor: theme.borderSubtle }]}>
          <ThemedText type="smallBold" themeColor="primary">
            {upcomingBranch.name}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {upcomingBranch.address}
          </ThemedText>
        </View>
      ) : null}
    </Card>
  ) : (
    <Card style={styles.emptyUpcoming}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.primarySoft }]}>
        <Icon name="calendar-outline" size={26} color="primary" />
      </View>
      <View style={styles.flex}>
        <ThemedText type="heading">Chưa có lịch khám sắp tới</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Đặt lịch khám trực tuyến nhanh chóng chỉ với 3 bước.
        </ThemedText>
      </View>
    </Card>
  );

  const followUpCard = pendingFollowUp ? (
    <Card
      accent={theme.warning}
      style={styles.followUpCard}
      onPress={() => router.push('/client/medications')}
      accessibilityLabel="Xem nhắc tái khám">
      <View style={styles.followUpHeader}>
        <View style={styles.followUpTitleRow}>
          <Icon name="alarm-outline" size={18} color="warning" />
          <ThemedText type="heading" themeColor="warningText" style={styles.flex} numberOfLines={2}>
            Nhắc tái khám · {fmtDate(pendingFollowUp.recommended_date)}
          </ThemedText>
        </View>
        <Icon name="chevron-forward" size={18} color="warning" />
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        {pendingFollowUp.reason} Chạm để chọn khung giờ tái khám phù hợp.
      </ThemedText>
    </Card>
  ) : isDesktop ? (
    <Card style={styles.followUpCard}>
      <View style={styles.row}>
        <Icon name="checkmark-circle-outline" size={18} color="success" />
        <ThemedText type="heading">Nhắc tái khám & Đơn thuốc</ThemedText>
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        Hiện chưa có lịch nhắc tái khám nào cần xử lý. Bạn có thể xem lại đơn thuốc và lịch uống thuốc bất cứ lúc nào.
      </ThemedText>
      <Button
        title="Xem đơn thuốc"
        variant="soft"
        size="sm"
        icon="medkit-outline"
        onPress={() => router.push('/client/medications')}
      />
    </Card>
  ) : null;

  const secondaryRows = (
    <View style={styles.secondaryList}>
      <CompactRow
        icon="chatbubble-ellipses-outline"
        title="Trợ lý AI"
        subtitle="Tra cứu thuốc, giá minh họa, bác sĩ và đặt lịch"
        onPress={() => router.push('/client/ai-assistant')}
      />
      <CompactRow
        icon="card-outline"
        title="Thanh toán"
        subtitle="Khoản cần trả, đã trả và tiền hoàn lại"
        onPress={() => router.push('/client/payments')}
      />
      <CompactRow
        icon="compass-outline"
        title="Tìm phòng & Chỉ đường nội viện (2D/3D)"
        subtitle="Bản đồ tòa nhà, tầng, thang máy và quét mã QR vị trí"
        onPress={() =>
          router.push({
            pathname: '/client/indoor-nav',
            params: {
              branchId: upcomingBranch?.id,
              appointmentId: upcoming?.appointment.id,
            },
          })
        }
      />
      <CompactRow
        icon="layers-outline"
        title="Chuyên khoa"
        subtitle="Tìm bác sĩ theo từng chuyên khoa"
        onPress={() => router.push('/client/specialties')}
      />
      {env.clinicPhone ? (
        <CompactRow
          icon="call-outline"
          title="Tổng đài hỗ trợ phòng khám"
          subtitle={`Gọi trực tiếp ${env.clinicPhone}`}
          onPress={() => Linking.openURL(`tel:${env.clinicPhone.replace(/\s/g, '')}`)}
        />
      ) : null}
    </View>
  );

  const quickServices = (
    <View style={styles.section}>
      <ThemedText type="subtitle">Tiện ích khám bệnh</ThemedText>
      <ResponsiveGrid mobileColumns={2} tabletColumns={2} desktopColumns={4} gap={Spacing.md}>
        <ServiceTile
          icon="people-outline"
          tone="info"
          title="Đội ngũ bác sĩ"
          subtitle="Chuyên khoa & giá khám"
          onPress={() => router.push('/client/doctors')}
        />
        <ServiceTile
          icon="calendar-outline"
          tone="success"
          title="Lịch hẹn của tôi"
          subtitle="Theo dõi & check-in QR"
          onPress={() => router.navigate('/client/appointments')}
        />
        <ServiceTile
          icon="medkit-outline"
          tone="purple"
          title="Đơn thuốc"
          subtitle="Nhắc uống & tái khám"
          onPress={() => router.push('/client/medications')}
        />
        <ServiceTile
          icon="map-outline"
          tone="warning"
          title="Chi nhánh"
          subtitle="Bản đồ & chỉ đường"
          onPress={() => router.push('/client/branches')}
        />
      </ResponsiveGrid>
    </View>
  );

  return (
    <Screen scroll>
      {/* Top Row: Greeting + Sync Status */}
      {isDesktop ? (
        <View style={styles.desktopTopRow}>
          <PageHeader
            title={`Xin chào${name ? `, ${name}` : ''}`}
            subtitle="Chăm sóc sức khỏe chủ động cùng ClinicCare"
            style={styles.flex}
          />
          <View style={styles.desktopSyncWrap}>
            <SyncStatusBanner />
          </View>
        </View>
      ) : (
        <>
          <SyncStatusBanner />
          <PageHeader
            title={`Xin chào${name ? `, ${name}` : ''}`}
            subtitle="Chăm sóc sức khỏe chủ động cùng ClinicCare"
          />
        </>
      )}

      {/* Main Content Area: 60/40 Split on Desktop, 1-column Stack on Mobile */}
      {isOnline ? <BillingAlert /> : null}
      {isDesktop ? (
        <>
          <View style={styles.desktopMainRow}>
            <View style={styles.desktopMainLeft}>
              {upcomingSection}
              <Button
                title="Đặt lịch khám ngay"
                size="lg"
                icon="add-circle"
                fullWidth
                onPress={() => router.navigate('/client/booking')}
              />
            </View>
            <View style={styles.desktopMainRight}>
              {followUpCard}
              {secondaryRows}
            </View>
          </View>
          {quickServices}
        </>
      ) : (
        <>
          {followUpCard}
          {upcomingSection}
          <Button
            title="Đặt lịch khám ngay"
            size="lg"
            icon="add-circle"
            fullWidth
            onPress={() => router.navigate('/client/booking')}
          />
          {quickServices}
          {secondaryRows}
        </>
      )}
    </Screen>
  );
}

function ServiceTile({
  icon,
  tone,
  title,
  subtitle,
  onPress,
}: {
  icon: IconName;
  tone: StatusTone;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const palette = statusPalette(theme, tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      onPress={onPress}
      style={({ pressed, hovered }) => [
        styles.tile,
        Platform.OS === 'web' && styles.pointer,
        {
          backgroundColor: theme.surface,
          borderColor: pressed || (Platform.OS === 'web' && hovered) ? palette.dot : theme.border,
          opacity: pressed ? 0.9 : 1,
        },
      ]}>
      <View style={[styles.tileIcon, { backgroundColor: palette.bg }]}>
        <Icon name={icon} size={24} rawColor={palette.dot} />
      </View>
      <View style={styles.tileText}>
        <ThemedText type="heading" numberOfLines={2}>
          {title}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary" numberOfLines={2}>
          {subtitle}
        </ThemedText>
      </View>
    </Pressable>
  );
}

function CompactRow({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed, hovered }) => [
        styles.compactRow,
        Platform.OS === 'web' && styles.pointer,
        {
          backgroundColor: theme.surface,
          borderColor: pressed || (Platform.OS === 'web' && hovered) ? theme.primary : theme.border,
          opacity: pressed ? 0.9 : 1,
        },
      ]}>
      <View style={[styles.compactIcon, { backgroundColor: theme.primarySoft }]}>
        <Icon name={icon} size={20} color="primary" />
      </View>
      <View style={styles.flex}>
        <ThemedText type="label">{title}</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {subtitle}
        </ThemedText>
      </View>
      <Icon name="chevron-forward" size={18} color="textTertiary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  desktopTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.xxl,
  },
  desktopSyncWrap: {
    minWidth: 340,
    maxWidth: 460,
    flexShrink: 0,
  },
  desktopMainRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.xxl,
  },
  desktopMainLeft: {
    flex: 3,
    gap: Spacing.lg,
    minWidth: 0,
  },
  desktopMainRight: {
    flex: 2,
    gap: Spacing.md,
    minWidth: 0,
  },
  followUpCard: { gap: Spacing.sm },
  followUpHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  followUpTitleRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  upcomingCard: { gap: Spacing.md },
  emptyUpcoming: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleStrip: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: Spacing.md,
    gap: Spacing.xs,
  },
  timeRow: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm },
  doctorRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, flexWrap: 'wrap' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  section: { gap: Spacing.md },
  tile: {
    flex: 1,
    minHeight: 112,
    padding: Spacing.lg,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  tileIcon: {
    width: 44,
    height: 44,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileText: { gap: 2 },
  secondaryList: { gap: Spacing.sm },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 60,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  compactIcon: {
    width: 38,
    height: 38,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1, gap: 2 },
  pointer: { cursor: 'pointer' },
});
