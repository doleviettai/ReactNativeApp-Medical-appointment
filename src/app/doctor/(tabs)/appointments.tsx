import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { assertOnlineForCheckIn } from '@/core/data/offline-repository';
import { doctorStage, quickDoctorAction } from '@/core/domain/appointment-rules';
import { callNumbers } from '@/core/domain/queue-rules';
import { feeOf } from '@/core/domain/payment-rules';
import type { AppointmentView, DoctorAction } from '@/core/domain/types';
import { errorCode } from '@/core/errors';
import { fmtDate, fmtVND, timeLabel, weekdayOf } from '@/core/utils/format';
import { useDoctorAction, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { canReschedule } from '@/features/doctor/model/insights';
import {
  countTabs,
  DOCTOR_TABS,
  filterDoctorAppointments,
  hasOtherOngoing,
  type DoctorTab,
} from '@/features/doctor/model/workspace';
import { DoctorAppointmentRow, quickLabel } from '@/features/doctor/ui/doctor-parts';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE, WEEKDAY_LONG } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { MaxContentWidth, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { Divider, FilterBar, InfoBox, InfoRow, StatusBadge } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { SyncStatusBanner } from '@/shared/ui/sync-status-banner';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const TAB_LABEL: Record<DoctorTab, string> = {
  all: 'Tất cả',
  pending: 'Chờ xác nhận',
  upcoming: 'Sắp khám',
  queue: 'Đã đến / Chờ khám',
  ongoing: 'Đang khám',
  awaiting_results: 'Chờ kết quả',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  no_show: 'Vắng mặt',
};

const isTab = (v: string | undefined): v is DoctorTab => !!v && (DOCTOR_TABS as string[]).includes(v);

/**
 * FR-09 / FR-12: Doctor appointments.
 * - Mobile / Tablet (< 1024px): compact card list; tap opens detail screen.
 * - Desktop (>= 1024px): Split View — appointment list on left, live detail & actions panel on right.
 */
export default function DoctorAppointmentsScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const theme = useTheme();
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const contentStyle = useListContentStyle();
  const { user } = useSession();
  const { isOnline, doctorBundle } = useOffline();
  const { data, loading, error, reload } = useDoctorWorkspace(user?.id);
  const action = useDoctorAction(user?.id);
  const [tab, setTab] = useState<DoctorTab>(isTab(params.tab) ? params.tab : 'all');
  const [query, setQuery] = useState('');
  const [todayOnly, setTodayOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Follow ?tab= when opened from the dashboard links (adjust state during render).
  const [lastParam, setLastParam] = useState(params.tab);
  if (params.tab !== lastParam) {
    setLastParam(params.tab);
    if (isTab(params.tab)) setTab(params.tab);
  }

  const views = !isOnline && doctorBundle ? doctorBundle.todayAppointments : (data?.appointments ?? []);
  const items = filterDoctorAppointments(views, { tab, query, todayOnly });
  const counts = countTabs(views);
  const turns = callNumbers(views);
  const filtering = tab !== 'all' || !!query || todayOnly;

  const selectedView = isDesktop
    ? (items.find((v) => v.appointment.id === selectedId) ?? items[0] ?? null)
    : null;

  async function quick(view: AppointmentView, act: DoctorAction) {
    if (!isOnline) {
      try {
        assertOnlineForCheckIn(false);
      } catch (err) {
        toast({ tone: 'error', ...ERROR_MESSAGE[errorCode(err)] });
      }
      return;
    }
    const result = await action.run(view.appointment.id, act);
    if (!result.ok) toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    else if (act === 'start' && !isDesktop) {
      router.push({ pathname: '/doctor/appointment/[id]', params: { id: view.appointment.id } });
    }
  }

  function clearFilters() {
    setTab('all');
    setQuery('');
    setTodayOnly(false);
    router.setParams({ tab: undefined });
  }

  const header = (
    <View style={styles.header}>
      <SyncStatusBanner />
      <PageHeader
        titleInBar
        title="Lịch hẹn của tôi"
        subtitle="Theo dõi trạng thái, tiếp nhận và khám bệnh nhân"
        action={
          <Button
            title="Tạo khung giờ"
            icon="add"
            size="sm"
            onPress={() => router.push('/doctor/slot-generator')}
          />
        }
      />
      <FilterBar
        value={tab}
        onChange={(t) => {
          setTab(t);
          router.setParams({ tab: t === 'all' ? undefined : t });
        }}
        options={DOCTOR_TABS.map((id) => ({ id, label: TAB_LABEL[id], count: counts[id] }))}
      />
      <TextField
        icon="search-outline"
        placeholder="Tên bệnh nhân, số điện thoại, mã lịch…"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      <View style={styles.row}>
        <FilterChip label="Chỉ hôm nay" selected={todayOnly} onPress={() => setTodayOnly((v) => !v)} />
        {filtering ? <Button title="Xóa bộ lọc" variant="ghost" size="sm" onPress={clearFilters} /> : null}
      </View>
    </View>
  );

  const hasOfflineCache = !isOnline && !!doctorBundle;

  if (loading && !data && !hasOfflineCache) {
    return (
      <Screen>
        <View style={contentStyle}>
          {header}
          <SkeletonList count={4} height={100} />
        </View>
      </Screen>
    );
  }
  if (error && !hasOfflineCache) {
    return (
      <Screen>
        <View style={contentStyle}>
          <ErrorState onRetry={reload} />
        </View>
      </Screen>
    );
  }

  const listEl = (
    <FlatList
      data={items}
      keyExtractor={(v) => v.appointment.id}
      ListHeaderComponent={header}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={isDesktop ? styles.splitListContent : contentStyle}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
      renderItem={({ item }) => {
        const isSelected = isDesktop && selectedView?.appointment.id === item.appointment.id;
        return (
          <View
            style={
              isSelected
                ? [styles.selectedWrap, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]
                : undefined
            }>
            <DoctorAppointmentRow
              view={item}
              otherOngoing={hasOtherOngoing(views, item.appointment.id)}
              busy={action.pendingId === item.appointment.id}
              turn={turns.get(item.appointment.id)}
              onOpen={() => {
                if (isDesktop) setSelectedId(item.appointment.id);
                else router.push({ pathname: '/doctor/appointment/[id]', params: { id: item.appointment.id } });
              }}
              onAction={(act) => quick(item, act)}
            />
          </View>
        );
      }}
      ListEmptyComponent={
        <EmptyState
          icon="search-outline"
          title={filtering ? 'Không tìm thấy kết quả' : 'Chưa có dữ liệu'}
          description={filtering ? 'Thử đổi từ khóa hoặc bộ lọc.' : 'Các lịch hẹn của bạn sẽ hiển thị tại đây.'}
        />
      }
    />
  );

  if (!isDesktop) {
    return <Screen>{listEl}</Screen>;
  }

  // Desktop Split View: Left list + Right live detail & action panel
  const nextAct = selectedView
    ? quickDoctorAction(selectedView.appointment, selectedView.slot, {
        now: new Date(),
        otherOngoing: hasOtherOngoing(views, selectedView.appointment.id),
      })
    : null;

  return (
    <Screen>
      <View style={[styles.splitRoot, { paddingHorizontal: contentStyle.paddingHorizontal }]}>
        <View style={styles.splitLeft}>{listEl}</View>
        <View style={styles.splitRight}>
          {selectedView ? (
            <ScrollView contentContainerStyle={styles.detailScroll} showsVerticalScrollIndicator={false}>
              <Card style={styles.detailCard} accent={theme.primary}>
                <View style={styles.rowBetween}>
                  <StatusBadge stage={doctorStage(selectedView.appointment)} />
                  <ThemedText type="caption" themeColor="textTertiary" selectable>
                    Mã #{selectedView.appointment.id}
                  </ThemedText>
                </View>

                <View style={styles.personRow}>
                  <Avatar name={selectedView.patient.full_name} url={selectedView.patient.avatar_url} size={52} />
                  <View style={styles.flex}>
                    <ThemedText type="subtitle">{selectedView.patient.full_name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" selectable>
                      {selectedView.patient.phone || selectedView.patient.email || 'Chưa cập nhật liên hệ'}
                    </ThemedText>
                  </View>
                </View>

                <InfoBox>
                  <InfoRow
                    icon="calendar-outline"
                    label="Ngày khám"
                    value={`${WEEKDAY_LONG[weekdayOf(selectedView.slot.slot_date)]}, ${fmtDate(selectedView.slot.slot_date)}`}
                  />
                  <InfoRow
                    icon="time-outline"
                    label="Khung giờ"
                    value={`${timeLabel(selectedView.slot.start_time)} – ${timeLabel(selectedView.slot.end_time)}`}
                    valueColor="primary"
                  />
                  <InfoRow
                    icon="cash-outline"
                    label="Phí khám"
                    value={`${fmtVND(feeOf(selectedView))}${selectedView.appointment.payment_status === 'paid' ? ' · Đã trả' : ''}`}
                  />
                </InfoBox>

                <View style={styles.detailSection}>
                  <ThemedText type="label" themeColor="textSecondary">
                    Lý do khám / Triệu chứng
                  </ThemedText>
                  <ThemedText>{selectedView.appointment.reason || 'Bệnh nhân không ghi chú triệu chứng.'}</ThemedText>
                </View>

                {selectedView.appointment.doctor_note ? (
                  <View style={styles.detailSection}>
                    <ThemedText type="label" themeColor="successText">
                      Kết luận / Ghi chú bác sĩ
                    </ThemedText>
                    <ThemedText>{selectedView.appointment.doctor_note}</ThemedText>
                  </View>
                ) : null}

                <Divider />

                <View style={styles.detailActions}>
                  {nextAct ? (
                    <Button
                      title={quickLabel(nextAct, selectedView.appointment)}
                      size="lg"
                      icon="checkmark-circle-outline"
                      loading={action.pendingId === selectedView.appointment.id}
                      onPress={() => quick(selectedView, nextAct)}
                      fullWidth
                    />
                  ) : null}
                  <Button
                    title="Mở trang khám & kê đơn chi tiết"
                    variant={nextAct ? 'soft' : 'primary'}
                    icon="document-text-outline"
                    onPress={() =>
                      router.push({
                        pathname: '/doctor/appointment/[id]',
                        params: { id: selectedView.appointment.id },
                      })
                    }
                    fullWidth
                  />
                  <View style={styles.row}>
                    <Button
                      title="Hồ sơ bệnh nhân"
                      variant="secondary"
                      size="sm"
                      icon="person-outline"
                      onPress={() =>
                        router.push({
                          pathname: '/doctor/patient/[id]',
                          params: { id: selectedView.patient.id },
                        })
                      }
                      style={styles.flex}
                    />
                    {canReschedule(selectedView.appointment) ? (
                      <Button
                        title="Đổi lịch"
                        variant="secondary"
                        size="sm"
                        icon="swap-horizontal-outline"
                        onPress={() =>
                          router.push({
                            pathname: '/doctor/reschedule',
                            params: { id: selectedView.appointment.id },
                          })
                        }
                        style={styles.flex}
                      />
                    ) : null}
                  </View>
                </View>
              </Card>
            </ScrollView>
          ) : (
            <EmptyState
              icon="calendar-outline"
              title="Chọn một lịch hẹn"
              description="Nhấp vào ca khám bên trái để xem thông tin chi tiết và thao tác nhanh."
            />
          )}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  flex: { flex: 1 },
  splitRoot: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: Spacing.xxl,
    paddingTop: Spacing.lg,
  },
  splitLeft: { flex: 1.15, minWidth: 0 },
  splitListContent: { gap: Spacing.md, paddingBottom: Spacing.xxxl },
  splitRight: { flex: 1, minWidth: 320, maxWidth: 440 },
  detailScroll: { paddingBottom: Spacing.xxxl },
  detailCard: { gap: Spacing.md },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  detailSection: { gap: Spacing.xs },
  detailActions: { gap: Spacing.sm },
  selectedWrap: {
    borderRadius: Radius.md + 2,
    borderCurve: 'continuous',
    borderWidth: 2,
    padding: 2,
  },
});
