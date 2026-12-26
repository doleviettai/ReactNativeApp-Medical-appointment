import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { STATUSES } from '@/core/domain/analytics';
import { fmtCompactVND, fmtDate, fmtPct, fmtShortDate, fmtVND } from '@/core/utils/format';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { buildReport, reportRange, type ReportPreset } from '@/features/admin/model/admin-selectors';
import { Section } from '@/features/admin/ui/admin-parts';
import { STATUS_META } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { BarList, ColumnChart, Legend } from '@/shared/ui/bar-chart';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { StatCard } from '@/shared/ui/stat-card';
import { ThemedText } from '@/shared/ui/themed-text';

const PRESETS: { id: ReportPreset; label: string }[] = [
  { id: '7', label: '7 ngày qua' },
  { id: '30', label: '30 ngày qua' },
  { id: 'next14', label: '14 ngày tới' },
  { id: 'all', label: 'Toàn bộ' },
];

/**
 * Web: /admin/reports. Date presets replace the free date inputs; CSV/PDF export (browser download
 * and print) is not ported to mobile.
 */
export default function AdminReportsScreen() {
  const theme = useTheme();
  const { data, error, reload } = useAdminSnapshot();
  const [preset, setPreset] = useState<ReportPreset>('30');
  if (!data) return <ScreenFallback error={error} onRetry={reload} />;

  const [from, to] = reportRange(preset);
  const r = buildReport(data, from, to);
  const days = r.days.length > 31 ? r.days.slice(-31) : r.days;

  return (
    <Screen scroll>
      <ThemedText type="small" themeColor="textSecondary">
        Theo ngày khám từ <ThemedText type="smallBold">{fmtDate(from)}</ThemedText> đến <ThemedText type="smallBold">{fmtDate(to)}</ThemedText>
      </ThemedText>
      <View style={styles.wrap}>
        {PRESETS.map((p) => (
          <FilterChip key={p.id} label={p.label} selected={preset === p.id} onPress={() => setPreset(p.id)} />
        ))}
      </View>

      <ResponsiveGrid mobileColumns={2} tabletColumns={2} desktopColumns={4} gap={Spacing.md}>
        <StatCard label="Tổng lịch hẹn" value={r.total} icon="calendar-outline" />
        <StatCard label="Hoàn thành" value={r.counts.completed} icon="checkmark-circle-outline" tone="success" hint={fmtPct(r.completionRate)} />
        <StatCard label="Tỷ lệ hủy" value={fmtPct(r.cancelRate)} icon="close-circle-outline" tone="danger" hint={`${r.counts.cancelled} lượt`} />
        <StatCard label="Thực thu" value={fmtCompactVND(r.revenue)} icon="wallet-outline" tone="success" hint="khám và dịch vụ, đã trừ tiền hoàn" />
      </ResponsiveGrid>

      {r.total === 0 ? (
        <EmptyState icon="search-outline" title="Không có lịch hẹn trong khoảng thời gian này" description="Chọn khoảng ngày khác để xem báo cáo." />
      ) : (
        <>
          <Section title="Lịch hẹn theo ngày" subtitle="Tổng và hoàn thành">
            <Legend
              items={[
                ['Tổng', theme.primary],
                ['Hoàn thành', theme.accent],
              ]}
            />
            <ColumnChart
              accessibilityLabel={`Số lịch hẹn theo ngày từ ${fmtDate(from)} đến ${fmtDate(to)}`}
              data={days.map((d) => ({ key: d.date, label: fmtShortDate(d.date), value: d.total, inner: d.completed }))}
            />
          </Section>

          <Section title="Theo trạng thái">
            <BarList
              data={STATUSES.map((s) => ({ key: s, label: STATUS_META[s].label, value: r.counts[s], color: STATUS_META[s].color }))}
            />
          </Section>

          <Section title="Thực thu theo bác sĩ" subtitle="Tiền khám và dịch vụ của các lịch trong kỳ, đã trừ tiền hoàn">
            <BarList
              data={[...r.byDoctor]
                .sort((a, b) => b.revenue - a.revenue)
                .map((d) => ({ key: d.id, label: d.name, value: d.revenue, display: fmtCompactVND(d.revenue) }))}
            />
          </Section>

          <Section title="Thực thu theo chuyên khoa">
            <BarList
              color={theme.accent}
              data={[...r.bySpecialty]
                .sort((a, b) => b.revenue - a.revenue)
                .map((s) => ({ key: s.id, label: s.name, value: s.revenue, display: fmtCompactVND(s.revenue) }))}
            />
          </Section>

          <Section title="Theo bác sĩ">
            {r.byDoctor.map((d, i) => (
              <View key={d.id} style={styles.gapSm}>
                {i > 0 ? <Divider /> : null}
                <View style={styles.between}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">{d.name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {d.sub} · {d.total} lịch · {d.counts.completed} hoàn thành · {d.counts.cancelled} hủy · {d.counts.no_show} vắng
                    </ThemedText>
                  </View>
                  <ThemedText type="smallBold">{fmtVND(d.revenue)}</ThemedText>
                </View>
              </View>
            ))}
          </Section>

          <Section title="Lý do hủy" subtitle={`Từ ${r.counts.cancelled} lịch đã hủy`}>
            <BarList
              color={theme.danger}
              emptyText="Không có lịch hủy trong khoảng này"
              data={r.reasons.map((x) => ({
                key: x.reason || '__none',
                label: x.reason || '(Không ghi lý do)',
                value: x.count,
                display: `${x.count} · ${fmtPct(x.count / Math.max(1, r.counts.cancelled))}`,
              }))}
            />
          </Section>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  gapSm: { gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
});
