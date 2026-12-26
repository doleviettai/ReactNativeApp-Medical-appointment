import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  exportNoShowReportCsv,
  type AnalyticsDatePreset,
  type PatientRiskProfile,
} from '@/core/domain/no-show-analytics';
import { fmtCompactVND, fmtDate, fmtPct, fmtShortDate, fmtVND, timeLabel } from '@/core/utils/format';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import {
  useNoShowAnalytics,
  useNoShowRiskDashboard,
  useSetPatientDepositFlag,
  useUpdateNoShowPolicy,
} from '@/features/admin/hooks/use-no-show-analytics';
import { Section } from '@/features/admin/ui/admin-parts';
import { useBranches } from '@/features/branches/hooks/use-branches';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { exportCsvFile } from '@/shared/platform/csv-export';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { BarList, ColumnChart } from '@/shared/ui/bar-chart';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { ResponsiveGrid } from '@/shared/ui/responsive-grid';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { StatCard } from '@/shared/ui/stat-card';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const DATE_PRESETS: { id: AnalyticsDatePreset; label: string }[] = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'last7', label: '7 ngày' },
  { id: 'last30', label: '30 ngày' },
  { id: 'this_month', label: 'Tháng này' },
  { id: 'last_month', label: 'Tháng trước' },
  { id: 'custom', label: 'Tùy chỉnh' },
];

export default function AdminNoShowAnalyticsScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();

  const [preset, setPreset] = useState<AnalyticsDatePreset>('last30');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [branchId, setBranchId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [specialtyId, setSpecialtyId] = useState('');
  const [page, setPage] = useState(1);

  const [flagTarget, setFlagTarget] = useState<PatientRiskProfile | null>(null);
  const [flagReason, setFlagReason] = useState('');
  const [thresholdInput, setThresholdInput] = useState<string | null>(null);
  const [depositInput, setDepositInput] = useState<string | null>(null);

  const { data: snapshot } = useAdminSnapshot();
  const { data: branches } = useBranches({ includeInactive: true });
  const { data: reportData, error, reload } = useNoShowAnalytics(
    {
      preset,
      from: preset === 'custom' ? customFrom : undefined,
      to: preset === 'custom' ? customTo : undefined,
      branchId: branchId || undefined,
      doctorId: doctorId || undefined,
      specialtyId: specialtyId || undefined,
    },
    page,
  );
  const { data: riskData } = useNoShowRiskDashboard();
  const updatePolicyMut = useUpdateNoShowPolicy();
  const flagMut = useSetPatientDepositFlag();

  const thresholdCount = thresholdInput ?? String(riskData?.policy.no_show_threshold_count ?? 2);
  const depositVnd = depositInput ?? String(riskData?.policy.deposit_amount_vnd ?? 100_000);

  if (!reportData || !user) return <ScreenFallback error={error} onRetry={reload} />;
  const a = reportData.analytics;
  const totalPages = Math.max(1, Math.ceil(reportData.totalNoShowItems / reportData.pageSize));

  async function handleExportCsv() {
    const csv = exportNoShowReportCsv(a);
    const filename = `Bao_cao_NoShow_${a.from}_${a.to}.csv`;
    const mode = await exportCsvFile(filename, csv);
    if (mode === 'downloaded') {
      toast({ tone: 'success', title: 'Đã tải xuống báo cáo CSV', description: filename });
    } else if (mode === 'shared') {
      toast({ tone: 'success', title: 'Đã chia sẻ báo cáo CSV' });
    } else {
      toast({ tone: 'info', title: 'Đã tạo dữ liệu báo cáo CSV' });
    }
  }

  async function handleSavePolicy(nextEnabled: boolean, isToggle: boolean) {
    if (!user) return;
    const parsedThreshold = Number(thresholdCount);
    const parsedDeposit = Number(depositVnd);
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 1 || !Number.isFinite(parsedDeposit) || parsedDeposit < 0) {
      toast({ tone: 'error', title: 'Giá trị không hợp lệ', description: 'Ngưỡng No-show phải >= 1 và mức cọc phải >= 0.' });
      return;
    }
    const res = await updatePolicyMut.run(user.id, {
      enabled: nextEnabled,
      no_show_threshold_count: Math.floor(parsedThreshold),
      deposit_amount_vnd: Math.floor(parsedDeposit),
    });
    if (res.ok) {
      setThresholdInput(null);
      setDepositInput(null);
      toast({
        tone: 'success',
        title: isToggle
          ? nextEnabled
            ? 'Đã kích hoạt chính sách đặt cọc'
            : 'Đã tắt chính sách đặt cọc'
          : 'Đã lưu ngưỡng No-show & mức đặt cọc',
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  async function handleConfirmFlag() {
    if (!user || !flagTarget) return;
    const nextState = !flagTarget.isFlagged;
    const res = await flagMut.run(user.id, flagTarget.patient.id, nextState, flagReason);
    if (res.ok) {
      toast({
        tone: 'success',
        title: nextState ? 'Đã gắn cờ yêu cầu đặt cọc' : 'Đã gỡ cờ đặt cọc',
        description: 'Bệnh nhân đã nhận được thông báo rõ lý do.',
      });
      setFlagTarget(null);
      setFlagReason('');
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
    }
  }

  return (
    <Screen scroll>
      <Card style={styles.gap}>
        <View style={styles.between}>
          <View style={styles.flex}>
            <ThemedText type="heading">Bộ lọc thống kê No-Show</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Từ {fmtDate(a.from)} đến {fmtDate(a.to)} · Loại trừ {a.futureExcludedCount} lịch tương lai khỏi mẫu số
            </ThemedText>
          </View>
          <Button title="Xuất CSV" size="sm" variant="secondary" icon="download-outline" onPress={handleExportCsv} />
        </View>

        <View style={styles.wrap}>
          {DATE_PRESETS.map((p) => (
            <FilterChip
              key={p.id}
              label={p.label}
              selected={preset === p.id}
              onPress={() => {
                setPreset(p.id);
                setPage(1);
              }}
            />
          ))}
        </View>

        {preset === 'custom' ? (
          <View style={styles.rowTwo}>
            <View style={styles.flex}>
              <TextField label="Từ ngày (YYYY-MM-DD)" value={customFrom} onChangeText={setCustomFrom} placeholder="2026-12-01" />
            </View>
            <View style={styles.flex}>
              <TextField label="Đến ngày (YYYY-MM-DD)" value={customTo} onChangeText={setCustomTo} placeholder="2026-12-25" />
            </View>
          </View>
        ) : null}

        <SelectField
          label="Chi nhánh"
          value={branchId}
          options={[
            { value: '', label: 'Tất cả chi nhánh' },
            ...(branches ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
          onChange={(v) => {
            setBranchId(v);
            setPage(1);
          }}
        />
        <SelectField
          label="Bác sĩ"
          value={doctorId}
          options={[
            { value: '', label: 'Tất cả bác sĩ' },
            ...(snapshot?.doctors ?? []).map((d) => ({ value: d.doctor.id, label: d.profile.full_name })),
          ]}
          onChange={(v) => {
            setDoctorId(v);
            setPage(1);
          }}
        />
        <SelectField
          label="Chuyên khoa"
          value={specialtyId}
          options={[
            { value: '', label: 'Tất cả chuyên khoa' },
            ...(snapshot?.specialties ?? []).map((s) => ({ value: s.id, label: s.name })),
          ]}
          onChange={(v) => {
            setSpecialtyId(v);
            setPage(1);
          }}
        />
      </Card>

      <ResponsiveGrid mobileColumns={2} tabletColumns={2} desktopColumns={4} gap={Spacing.md}>
        <StatCard label="Tổng lịch" value={a.totalAppointments} icon="calendar-outline" hint={`${a.eligibleAppointments} đủ ĐK`} />
        <StatCard label="Tỷ lệ đến khám" value={fmtPct(a.attendanceRate)} icon="checkmark-circle-outline" tone="success" hint={`${a.completedCount} hoàn thành`} />
        <StatCard label="Tỷ lệ No-show" value={fmtPct(a.noShowRate)} icon="alert-circle-outline" tone="danger" hint={`${a.noShowCount} vắng mặt`} />
        <StatCard label="Tỷ lệ hủy lịch" value={fmtPct(a.cancelledRate)} icon="close-circle-outline" tone="warning" hint={`${a.cancelledCount} đã hủy`} />
      </ResponsiveGrid>

      <Card style={styles.gap}>
        <ThemedText type="heading">Phân tích doanh thu (Kế toán chính xác)</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Chỉ tính giao dịch đã thanh toán thành công (loại trừ {a.revenue.pendingPaymentCount} giao dịch chờ xử lý và{' '}
          {a.revenue.failedPaymentCount} giao dịch thất bại).
        </ThemedText>
        <ResponsiveGrid mobileColumns={2} tabletColumns={2} desktopColumns={4} gap={Spacing.md}>
          <StatCard label="Doanh thu dự kiến" value={fmtCompactVND(a.revenue.expectedRevenue)} icon="cash-outline" />
          <StatCard label="Thực thu" value={fmtCompactVND(a.revenue.actualRevenue)} icon="wallet-outline" tone="success" />
          <StatCard label="Hoàn tiền" value={fmtCompactVND(a.revenue.refundedAmount)} icon="return-down-back-outline" tone="warning" />
          <StatCard label="Doanh thu thuần" value={fmtCompactVND(a.revenue.netRevenue)} icon="trending-up-outline" tone="primary" />
        </ResponsiveGrid>
        <BarList
          data={[
            { key: 'exp', label: 'Doanh thu dự kiến', value: a.revenue.expectedRevenue, display: fmtVND(a.revenue.expectedRevenue), color: theme.primary },
            { key: 'act', label: 'Doanh thu thực thu', value: a.revenue.actualRevenue, display: fmtVND(a.revenue.actualRevenue), color: theme.success },
            { key: 'ref', label: 'Số tiền hoàn lại', value: a.revenue.refundedAmount, display: fmtVND(a.revenue.refundedAmount), color: theme.warning },
            { key: 'net', label: 'Doanh thu thuần', value: a.revenue.netRevenue, display: fmtVND(a.revenue.netRevenue), color: theme.accent },
          ]}
        />
      </Card>

      {a.eligibleAppointments === 0 ? (
        <EmptyState
          icon="analytics-outline"
          title="Chưa có dữ liệu thống kê đủ điều kiện"
          description="Thử mở rộng khoảng ngày hoặc bỏ bớt bộ lọc."
        />
      ) : (
        <>
          <Section title="No-show theo ngày" subtitle="Số lịch vắng mặt trên tổng lịch đủ điều kiện">
            <ColumnChart
              accessibilityLabel="Biểu đồ No-show theo ngày"
              data={a.byDay.slice(-21).map((d) => ({
                key: d.key,
                label: fmtShortDate(d.key),
                value: d.eligible,
                inner: d.noShow,
              }))}
            />
          </Section>

          <Section title="No-show theo khung giờ">
            <BarList
              color={theme.danger}
              emptyText="Không có dữ liệu khung giờ"
              data={a.byTimeSlot.map((s) => ({
                key: s.key,
                label: s.label,
                value: s.noShow,
                display: `${s.noShow}/${s.eligible} (${fmtPct(s.noShowRate)})`,
              }))}
            />
          </Section>

          <Section title="No-show theo chi nhánh">
            <BarList
              color={theme.warning}
              data={a.byBranch.map((b) => ({
                key: b.key,
                label: b.label,
                value: b.noShow,
                display: `${b.noShow}/${b.eligible} (${fmtPct(b.noShowRate)})`,
              }))}
            />
          </Section>

          <Section title="No-show theo bác sĩ">
            <BarList
              color={theme.purple}
              data={a.byDoctor.map((d) => ({
                key: d.key,
                label: d.label,
                value: d.noShow,
                display: `${d.noShow}/${d.eligible} (${fmtPct(d.noShowRate)})`,
              }))}
            />
          </Section>

          <Section title="Phân tích lý do hủy lịch">
            <BarList
              color={theme.danger}
              emptyText="Không có lịch hủy trong khoảng này"
              data={a.cancelReasons.map((r) => ({
                key: r.reason,
                label: r.reason,
                value: r.count,
                display: `${r.count} lượt`,
              }))}
            />
          </Section>

          <Section
            title={`Chi tiết lịch No-show (${reportData.totalNoShowItems})`}
            subtitle={`Trang ${reportData.page}/${totalPages}`}>
            {reportData.pageItems.length === 0 ? (
              <ThemedText type="small" themeColor="textSecondary">
                Không có lịch no-show trong phạm vi lọc.
              </ThemedText>
            ) : (
              reportData.pageItems.map((v, i) => (
                <View key={v.appointment.id} style={styles.gapSm}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push({ pathname: '/admin/appointment/[id]', params: { id: v.appointment.id } })}
                    style={styles.between}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        #{v.appointment.id} · {v.patient.full_name}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {fmtDate(v.slot.slot_date)} {timeLabel(v.slot.start_time)} · {v.doctor.profile.full_name}
                      </ThemedText>
                    </View>
                    <ThemedText type="link">Chi tiết</ThemedText>
                  </Pressable>
                </View>
              ))
            )}
            {totalPages > 1 ? (
              <View style={styles.between}>
                <Button title="Trang trước" size="sm" variant="secondary" disabled={page <= 1} onPress={() => setPage((p) => Math.max(1, p - 1))} />
                <Button title="Trang sau" size="sm" variant="secondary" disabled={page >= totalPages} onPress={() => setPage((p) => Math.min(totalPages, p + 1))} />
              </View>
            ) : null}
          </Section>
        </>
      )}

      {riskData ? (
        <Card accent={theme.warning} style={styles.gap}>
          <ThemedText type="heading">Quản lý rủi ro No-Show & Chính sách đặt cọc</ThemedText>
          <Notice tone={riskData.policy.enabled ? 'warning' : 'info'}>
            {riskData.policy.enabled
              ? `Chính sách ĐANG BẬT: ngưỡng ${riskData.policy.no_show_threshold_count} lần vắng, mức cọc ${fmtVND(riskData.policy.deposit_amount_vnd)}.`
              : 'Chính sách đặt cọc đang TẮT. Tài khoản gắn cờ chưa bị yêu cầu đặt cọc cho đến khi Admin kích hoạt.'}
          </Notice>

          <View style={styles.rowTwo}>
            <View style={styles.flex}>
              <TextField
                label="Ngưỡng số lần No-show"
                value={thresholdCount}
                onChangeText={setThresholdInput}
                keyboardType="number-pad"
              />
            </View>
            <View style={styles.flex}>
              <TextField
                label="Mức đặt cọc (VNĐ)"
                value={depositVnd}
                onChangeText={setDepositInput}
                keyboardType="number-pad"
              />
            </View>
          </View>

          <View style={styles.wrap}>
            <Button
              title={riskData.policy.enabled ? 'Tắt chính sách đặt cọc' : 'Kích hoạt chính sách đặt cọc'}
              variant={riskData.policy.enabled ? 'secondary' : 'primary'}
              size="sm"
              loading={updatePolicyMut.busy}
              onPress={() => handleSavePolicy(!riskData.policy.enabled, true)}
            />
            <Button
              title="Lưu ngưỡng & mức cọc"
              variant="secondary"
              size="sm"
              loading={updatePolicyMut.busy}
              onPress={() => handleSavePolicy(riskData.policy.enabled, false)}
            />
          </View>

          <Divider />
          <ThemedText type="smallBold">Danh sách bệnh nhân theo tần suất No-show</ThemedText>
          {riskData.risks.slice(0, 10).map((r) => (
            <View key={r.patient.id} style={[styles.riskRow, { backgroundColor: theme.backgroundElement }]}>
              <View style={styles.flex}>
                <ThemedText type="smallBold">
                  {r.patient.full_name} {r.isFlagged ? '🚩 (Cần đặt cọc)' : ''}
                </ThemedText>
                <ThemedText type="caption" themeColor="textSecondary">
                  Đặt {r.totalBooked} · Vắng {r.noShowCount} ({fmtPct(r.noShowRate)}) · Hủy {r.cancelledCount}
                  {r.lastNoShowAt ? ` · Vắng gần nhất ${fmtDate(r.lastNoShowAt)}` : ''}
                </ThemedText>
              </View>
              <Button
                title={r.isFlagged ? 'Gỡ cờ' : 'Gắn cờ'}
                size="sm"
                variant={r.isFlagged ? 'secondary' : 'danger'}
                onPress={() => {
                  setFlagTarget(r);
                  setFlagReason(r.isFlagged ? 'Bệnh nhân đã cải thiện lịch sử đến khám' : 'Tần suất vắng mặt vượt ngưỡng quy định');
                }}
              />
            </View>
          ))}
        </Card>
      ) : null}

      <ConfirmDialog
        open={!!flagTarget}
        tone={flagTarget?.isFlagged ? 'primary' : 'danger'}
        title={flagTarget?.isFlagged ? 'Gỡ cờ đặt cọc bắt buộc?' : 'Gắn cờ yêu cầu đặt cọc?'}
        message={
          flagTarget
            ? `${flagTarget.patient.full_name} sẽ nhận thông báo rõ lý do. Hệ thống KHÔNG khóa tài khoản bệnh nhân.`
            : undefined
        }
        confirmLabel="Xác nhận"
        confirmDisabled={!flagReason.trim()}
        loading={flagMut.busy}
        onClose={() => setFlagTarget(null)}
        onConfirm={handleConfirmFlag}>
        <TextField
          label="Lý do (bắt buộc, lưu vào lịch sử audit)"
          value={flagReason}
          onChangeText={setFlagReason}
          multiline
        />
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  gapSm: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  rowTwo: { flexDirection: 'row', gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  flex: { flex: 1 },
  riskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    padding: Spacing.two + 2,
    borderRadius: Radius.md,
  },
});
