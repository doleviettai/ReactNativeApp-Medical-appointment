import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { pctChange } from '@/core/domain/analytics';
import { fmtDate, fmtPct, fmtShortDate } from '@/core/utils/format';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { doctorReport, type DoctorReportPeriod } from '@/features/doctor/model/insights';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ColumnChart, Legend } from '@/shared/ui/bar-chart';
import { Card } from '@/shared/ui/card';
import { EmptyState } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { StatCard } from '@/shared/ui/stat-card';
import { ThemedText } from '@/shared/ui/themed-text';

/** Web: doctor ReportsView (no CSV export on mobile). */
export default function DoctorReportsScreen() {
  const theme = useTheme();
  const { user } = useSession();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  const [period, setPeriod] = useState<DoctorReportPeriod>('month');

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const r = doctorReport(data.appointments, period);
  const avg = r.duration.average;

  return (
    <Screen scroll>
      <Segmented
        value={period}
        onChange={setPeriod}
        options={[
          { id: 'week', label: '7 ngày' },
          { id: 'month', label: '30 ngày' },
          { id: 'quarter', label: '90 ngày' },
        ]}
      />
      <ThemedText type="small" themeColor="textSecondary">
        Từ {fmtDate(r.from)} đến {fmtDate(r.to)}
      </ThemedText>

      <ResponsiveGrid mobileColumns={2} tabletColumns={3} desktopColumns={3} gap={Spacing.md}>
        <StatCard label="Lịch hẹn" value={r.total} icon="calendar-outline" trend={pctChange(r.total, r.previousTotal)} hint="so với kỳ trước" />
        <StatCard label="Bệnh nhân" value={r.patients} icon="people-outline" />
        <StatCard label="Tỷ lệ hoàn thành" value={fmtPct(r.completionRate)} icon="checkmark-circle-outline" tone="success" hint={`${r.counts.completed} ca`} />
        <StatCard label="Tỷ lệ vắng mặt" value={fmtPct(r.noShowRate)} icon="alert-circle-outline" tone="danger" hint={`${r.counts.no_show} ca`} />
        <StatCard
          label="Thời gian khám TB"
          value={avg === null ? '—' : `${Math.round(avg)} phút`}
          icon="time-outline"
          tone="warning"
          hint={`${r.duration.samples} ca có ghi nhận`}
        />
      </ResponsiveGrid>

      {r.total === 0 ? (
        <EmptyState icon="bar-chart-outline" title="Chưa có lịch hẹn trong kỳ này" />
      ) : (
        <>
          <Card style={styles.gap}>
            <ThemedText type="heading">Lịch hẹn theo ngày</ThemedText>
            <Legend
              items={[
                ['Tổng', theme.primary],
                ['Hoàn thành', theme.accent],
              ]}
            />
            <ColumnChart
              accessibilityLabel="Số lịch hẹn theo ngày trong 14 ngày gần nhất"
              data={r.chart.map((d) => ({ key: d.date, label: fmtShortDate(d.date), value: d.total, inner: d.completed }))}
            />
          </Card>
          <Card style={styles.gap}>
            <ThemedText type="heading">Chi tiết theo ngày</ThemedText>
            {r.days.map((d, i) => (
              <View key={d.date} style={styles.gap}>
                {i > 0 ? <Divider /> : null}
                <View style={styles.between}>
                  <ThemedText type="smallBold">{fmtDate(d.date)}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {d.total} lịch · {d.completed} xong · {d.cancelled} hủy · {d.no_show} vắng
                  </ThemedText>
                </View>
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, flexWrap: 'wrap' },
});
