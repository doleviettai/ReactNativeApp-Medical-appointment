import { router } from 'expo-router';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { callNumbers } from '@/core/domain/queue-rules';
import type { AppointmentView, DoctorAction } from '@/core/domain/types';
import { clinicDate, fmtClock, fmtDate, weekdayOf } from '@/core/utils/format';
import { useSession } from '@/shared/session/session';
import { useDoctorBranch } from '@/features/branches/hooks/use-branches';
import { useDoctorAction, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { doctorDashboard, hasOtherOngoing, type DoctorTab } from '@/features/doctor/model/workspace';
import { DoctorAppointmentRow, MetricCard } from '@/features/doctor/ui/doctor-parts';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { StatusBadge } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { Screen } from '@/shared/ui/screen';
import { SyncStatusBanner } from '@/shared/ui/sync-status-banner';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const openDetail = (id: string) => router.push({ pathname: '/doctor/appointment/[id]', params: { id } });
const openList = (tab?: DoctorTab) => router.navigate({ pathname: '/doctor/appointments', params: tab ? { tab } : {} });

/** FR-08: doctor's day at a glance (web: /doctor TodayView). */
export default function DoctorTodayScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const { user } = useSession();
  const { isOnline, doctorBundle } = useOffline();
  const { data, loading, error, reload } = useDoctorWorkspace(user?.id);
  const { data: liveBranch } = useDoctorBranch(user?.id);
  const action = useDoctorAction(user?.id);

  const views = !isOnline && doctorBundle ? doctorBundle.todayAppointments : data?.appointments;
  const activeBranch = !isOnline && doctorBundle?.branch ? doctorBundle.branch : (liveBranch ?? null);

  if (loading && !views) {
    return (
      <Screen scroll>
        <SkeletonList count={4} height={110} />
      </Screen>
    );
  }
  if ((error || !data) && !views) {
    return (
      <Screen scroll>
        <ErrorState onRetry={reload} />
      </Screen>
    );
  }

  const effectiveViews = views ?? [];
  const d = doctorDashboard(effectiveViews);
  const today = clinicDate();
  const turns = callNumbers(effectiveViews);

  async function quick(view: AppointmentView, act: DoctorAction) {
    if (!isOnline) {
      toast({ tone: 'error', ...ERROR_MESSAGE.OFFLINE_NOT_ALLOWED });
      return;
    }
    const result = await action.run(view.appointment.id, act);
    if (!result.ok) toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    else if (act === 'start') openDetail(view.appointment.id);
  }

  const rows = (items: AppointmentView[]) =>
    items.map((v) => (
      <DoctorAppointmentRow
        key={v.appointment.id}
        view={v}
        otherOngoing={hasOtherOngoing(effectiveViews, v.appointment.id)}
        busy={action.pendingId === v.appointment.id}
        turn={turns.get(v.appointment.id)}
        onOpen={() => openDetail(v.appointment.id)}
        onAction={(act) => quick(v, act)}
      />
    ));

  const metrics: [string, number, string][] = [
    ['Lịch hẹn hôm nay', d.metrics.today, 'Theo ngày khám tại Việt Nam'],
    ['Chờ xác nhận', d.metrics.pending, 'Lịch hẹn cần phản hồi'],
    ['Đã tiếp nhận', d.metrics.checkedIn, 'Bệnh nhân đã đến hôm nay'],
    ['Đang chờ khám', d.metrics.waiting, 'Đã đến, chưa bắt đầu khám'],
    ['Đã hoàn thành', d.metrics.completed, 'Ca khám hoàn tất hôm nay'],
    ['Hủy / Vắng', d.metrics.cancelledOrNoShow, 'Trong lịch khám hôm nay'],
  ];

  const currentCaseCard = (
    <Card accent={d.current ? theme.primary : undefined} style={styles.gap}>
      <View style={styles.rowBetween}>
        <ThemedText type="heading">Ca đang khám</ThemedText>
        {d.current ? <StatusBadge stage="ongoing" /> : null}
      </View>
      {d.current ? (
        <>
          <View style={styles.person}>
            <Avatar name={d.current.patient.full_name} size={56} />
            <View style={styles.flex}>
              <ThemedText type="subtitle">{d.current.patient.full_name}</ThemedText>
              <ThemedText themeColor="textSecondary">{d.current.appointment.reason || 'Chưa có lý do khám'}</ThemedText>
              <ThemedText type="small" themeColor="textTertiary">
                Bắt đầu lúc {fmtClock(d.current.appointment.started_at!)}
              </ThemedText>
            </View>
          </View>
          <Button
            title="Tiếp tục ghi nhận kết quả"
            iconRight="arrow-forward"
            onPress={() => openDetail(d.current!.appointment.id)}
          />
        </>
      ) : (
        <EmptyState title="Chưa có ca đang khám" description="Tiếp nhận bệnh nhân rồi chọn Bắt đầu khám trong hàng đợi." />
      )}
    </Card>
  );

  const queueSection = (
    <Section title="Hàng đợi hôm nay" count={d.queue.length} link="Xem hàng đợi" onLink={() => openList('queue')}>
      {d.queue.length ? (
        rows(d.queue.slice(0, 4))
      ) : (
        <EmptyState title="Chưa có bệnh nhân chờ khám" description="Các bệnh nhân đã được tiếp nhận sẽ xuất hiện tại đây." />
      )}
      <Button
        title="Tiếp nhận bằng mã QR"
        icon="qr-code-outline"
        variant="secondary"
        onPress={() => router.push('/doctor/check-in')}
      />
    </Section>
  );

  const awaitingSection = d.awaiting.length ? (
    <Section title="Chờ kết quả" count={d.awaiting.length} link="Xem tất cả" onLink={() => openList('awaiting_results')}>
      {rows(d.awaiting)}
    </Section>
  ) : null;

  return (
    <Screen scroll refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}>
      <SyncStatusBanner />
      <PageHeader
        eyebrow="Không gian bác sĩ"
        title={`Xin chào, ${data?.me.profile.full_name ?? user?.full_name ?? ''}`}
        subtitle={`${WEEKDAY_LONG[weekdayOf(today)]}, ${fmtDate(today)}${data?.me.doctor.room ? ` · ${data.me.doctor.room}` : ''}`}
        action={
          <Button
            title="Xử lý lịch hẹn"
            icon="calendar-outline"
            onPress={() => openList()}
          />
        }
      />

      <ResponsiveGrid mobileColumns={2} tabletColumns={3} desktopColumns={3} gap={Spacing.md}>
        {metrics.map(([title, value, hint]) => (
          <MetricCard key={title} title={title} value={value} hint={hint} />
        ))}
      </ResponsiveGrid>

      {activeBranch ? (
        <Card accent={theme.primary} style={styles.gap}>
          <View style={styles.rowBetween}>
            <View style={styles.branchTitleRow}>
              <Icon name="location-outline" size={18} color="primary" />
              <ThemedText type="heading">{activeBranch.name}</ThemedText>
            </View>
            <ThemedText type="caption" themeColor="primary">
              Đồng bộ v{activeBranch.location_version}
            </ThemedText>
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            {activeBranch.address}
          </ThemedText>
          <ThemedText type="caption" themeColor="textTertiary">
            {[activeBranch.district, activeBranch.city].filter(Boolean).join(', ')}
            {activeBranch.latitude !== null && activeBranch.longitude !== null
              ? ` · GPS: ${activeBranch.latitude.toFixed(5)}, ${activeBranch.longitude.toFixed(5)}`
              : ''}
          </ThemedText>
        </Card>
      ) : null}

      {isDesktop ? (
        <View style={styles.desktopSplit}>
          <View style={[styles.splitCol, styles.sections]}>
            {currentCaseCard}
            {awaitingSection}
          </View>
          <View style={styles.splitCol}>{queueSection}</View>
        </View>
      ) : (
        <>
          {currentCaseCard}
          {awaitingSection}
          {queueSection}
        </>
      )}

      <Section title="Lịch khám hôm nay" count={d.today.length} link="Xem tất cả" onLink={() => openList()}>
        {d.today.length ? (
          rows(d.today.slice(0, 8))
        ) : (
          <EmptyState title="Hôm nay chưa có lịch hẹn" description="Bạn có thể tạo khung giờ để bệnh nhân đặt lịch mới." />
        )}
      </Section>

      <Section title="Cần xác nhận" count={d.pending.length} link="Xử lý lịch hẹn" onLink={() => openList('pending')}>
        {d.pending.length ? (
          rows(d.pending.slice(0, 4))
        ) : (
          <EmptyState title="Đã xử lý hết yêu cầu" description="Hiện không có lịch hẹn chờ xác nhận." />
        )}
      </Section>

      <Section title="Lịch sắp tới" link="Xem lịch" onLink={() => openList('upcoming')}>
        {d.upcoming.length ? (
          rows(d.upcoming)
        ) : (
          <EmptyState title="Chưa có lịch sắp tới" description="Các lịch hẹn trong tương lai sẽ hiển thị tại đây." />
        )}
      </Section>
    </Screen>
  );
}

function Section({
  title,
  count,
  link,
  onLink,
  children,
}: {
  title: string;
  count?: number;
  link: string;
  onLink: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.gap}>
      <View style={styles.rowBetween}>
        <ThemedText type="heading">
          {title}
          {count !== undefined ? <ThemedText themeColor="textTertiary"> ({count})</ThemedText> : null}
        </ThemedText>
        <ThemedText type="link" onPress={onLink} accessibilityRole="link">
          {link}
        </ThemedText>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  gap: { gap: Spacing.md },
  desktopSplit: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.lg },
  splitCol: { flex: 1, minWidth: 0 },
  sections: { gap: Spacing.lg },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  branchTitleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, flex: 1 },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
});
