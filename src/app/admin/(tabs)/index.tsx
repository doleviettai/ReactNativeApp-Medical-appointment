import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import type { AppointmentView } from '@/core/domain/types';
import { fmtCompactVND, fmtDate, fmtPct, fmtShortDate, weekdayOf } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { adminDashboard } from '@/features/admin/model/admin-selectors';
import { AdminAppointmentRow, CancelDialog, Section } from '@/features/admin/ui/admin-parts';
import { ERROR_MESSAGE, WEEKDAY_LONG, WEEKDAY_MINI } from '@/shared/i18n/vi';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { BarList, ColumnChart, Legend } from '@/shared/ui/bar-chart';
import { Button } from '@/shared/ui/button';
import { EmptyState } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { StatCard } from '@/shared/ui/stat-card';
import { useToast } from '@/shared/ui/toast';

const openAppointment = (id: string) => router.push({ pathname: '/admin/appointment/[id]', params: { id } });

/** Web: /admin Dashboard — KPIs, last 7 days, specialties, pending approvals. */
export default function AdminDashboardScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const { data, loading, error, reload } = useAdminSnapshot();
  const confirm = useAdminAction('adminConfirm');
  const cancel = useAdminAction('adminCancel');
  const [cancelFor, setCancelFor] = useState<AppointmentView | null>(null);
  const [approving, setApproving] = useState<string | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const d = adminDashboard(data);

  async function approve(v: AppointmentView) {
    setApproving(v.appointment.id);
    const r = await confirm.run([v.appointment.id]);
    setApproving(null);
    if (r.ok) toast({ tone: 'success', title: `Đã xác nhận lịch hẹn #${v.appointment.id}`, description: v.patient.full_name });
    else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
  }

  return (
    <Screen scroll refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}>
      <PageHeader
        eyebrow="Tổng quan quản trị"
        title="Hôm nay"
        subtitle={`${WEEKDAY_LONG[weekdayOf(d.today)]}, ${fmtDate(d.today)} · Dữ liệu theo ngày khám`}
        action={
          <View style={styles.headerActions}>
            <Button title="Tiếp nhận" icon="qr-code-outline" variant="secondary" onPress={() => router.push('/admin/check-in')} />
            <Button title="Tạo lịch hẹn" icon="add" onPress={() => router.push('/admin/appointment-new')} />
          </View>
        }
      />

      <ResponsiveGrid mobileColumns={2} tabletColumns={2} desktopColumns={4} gap={Spacing.md}>
        <StatCard label="Lịch hẹn hôm nay" value={d.kpi.today} icon="calendar-outline" trend={d.kpi.todayTrend} hint="so với tuần trước" />
        <StatCard
          label="Chờ xác nhận"
          value={d.kpi.pending}
          icon="hourglass-outline"
          tone="warning"
          trend={d.kpi.pendingTrend}
          goodWhenUp={false}
          hint="lịch mới 7 ngày"
        />
        <StatCard label="Đã xác nhận" value={d.kpi.confirmed} icon="checkmark-done-outline" tone="success" trend={d.kpi.confirmedTrend} hint="so với tuần trước" />
        <StatCard
          label="Hủy / Vắng mặt"
          value={d.kpi.cancelNoShow}
          icon="close-circle-outline"
          tone="danger"
          trend={d.kpi.cancelNoShowTrend}
          goodWhenUp={false}
          hint="so với tuần trước"
        />
        <StatCard label="Bác sĩ hoạt động" value={d.kpi.activeDoctors} icon="medkit-outline" hint={`trên ${data.doctors.length} bác sĩ`} />
        <StatCard label="Bệnh nhân" value={d.kpi.patients} icon="people-outline" trend={d.kpi.patientsTrend} hint="so với 30 ngày trước" />
        <StatCard label="Lấp đầy 7 ngày tới" value={fmtPct(d.kpi.fill)} icon="pie-chart-outline" hint="khung giờ đã được đặt" />
        <StatCard
          label="Thực thu 14 ngày"
          value={fmtCompactVND(d.kpi.revenue)}
          icon="wallet-outline"
          tone="success"
          trend={d.kpi.revenueTrend}
          hint="đã trừ tiền hoàn"
        />
      </ResponsiveGrid>

      <View style={isDesktop ? styles.chartsRow : styles.chartsStack}>
        <View style={styles.flex}>
          <Section
            title="Lịch hẹn 7 ngày gần đây"
            subtitle={`${fmtDate(d.last7[0]?.date)} – ${fmtDate(d.today)} · Tổng ${d.last7Total} lịch hẹn`}>
            <Legend
              items={[
                ['Lịch hẹn', theme.primary],
                ['Đã khám', theme.accent],
              ]}
            />
            <ColumnChart
              accessibilityLabel="Số lịch hẹn theo ngày trong 7 ngày gần đây"
              data={d.last7.map((b) => ({
                key: b.date,
                label: `${WEEKDAY_MINI[weekdayOf(b.date)]} ${fmtShortDate(b.date).slice(0, 2)}`,
                value: b.total,
                inner: b.completed,
              }))}
            />
          </Section>
        </View>

        <View style={styles.flex}>
          <Section title="Phân bổ theo chuyên khoa" subtitle="Khối lượng lịch khám">
            <BarList data={d.bySpecialty.slice(0, 5).map((s) => ({ key: s.id, label: s.name, value: s.value }))} />
          </Section>
        </View>
      </View>

      <Section
        title="Lịch hẹn chờ duyệt"
        subtitle={`${d.pending.length} lịch hẹn cần xác nhận`}
        action={<Button title="Xem tất cả" size="sm" variant="ghost" onPress={() => router.navigate({ pathname: '/admin/appointments', params: { status: 'pending' } })} />}>
        {d.pending.length === 0 ? (
          <EmptyState icon="checkmark-done-outline" title="Không có lịch chờ duyệt" description="Mọi lịch hẹn đã được xử lý." />
        ) : (
          d.pending.slice(0, 8).map((v) => (
            <AdminAppointmentRow
              key={v.appointment.id}
              view={v}
              onPress={() => openAppointment(v.appointment.id)}
              actions={
                <>
                  <Button title="Từ chối" size="sm" variant="secondary" onPress={() => setCancelFor(v)} />
                  <Button
                    title="Duyệt"
                    icon="checkmark"
                    size="sm"
                    variant="success"
                    loading={approving === v.appointment.id}
                    disabled={approving !== null}
                    onPress={() => approve(v)}
                  />
                </>
              }
            />
          ))
        )}
      </Section>

      <CancelDialog
        view={cancelFor}
        busy={cancel.busy}
        onClose={() => setCancelFor(null)}
        onConfirm={async (reason) => {
          // Read nullable state via a guarded local: React Compiler evaluates `x!.a.b` paths during render.
          const target = cancelFor;
          if (!target) return;
          const r = await cancel.run(target.appointment.id, reason);
          if (r.ok) {
            toast({ tone: 'success', title: `Đã hủy lịch hẹn #${target.appointment.id}`, description: 'Khung giờ đã được mở lại để đặt.' });
            setCancelFor(null);
          } else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chartsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.lg },
  chartsStack: { gap: Spacing.lg },
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  flex: { flex: 1, minWidth: 0 },
});
