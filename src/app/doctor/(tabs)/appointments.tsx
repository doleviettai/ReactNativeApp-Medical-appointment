import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import type { AppointmentView, DoctorAction } from '@/core/domain/types';
import { useSession } from '@/shared/session/session';
import { useDoctorAction, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import {
  countTabs,
  DOCTOR_TABS,
  filterDoctorAppointments,
  hasOtherOngoing,
  type DoctorTab,
} from '@/features/doctor/model/workspace';
import { DoctorAppointmentRow } from '@/features/doctor/ui/doctor-parts';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { FilterBar } from '@/shared/ui/misc';
import { listContentStyle, Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { useToast } from '@/shared/ui/toast';

const TAB_LABEL: Record<DoctorTab, string> = {
  all: 'Tất cả',
  pending: 'Chờ xác nhận',
  upcoming: 'Sắp khám',
  queue: 'Đã đến / Chờ khám',
  ongoing: 'Đang khám',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  no_show: 'Vắng mặt',
};

const isTab = (v: string | undefined): v is DoctorTab => !!v && (DOCTOR_TABS as string[]).includes(v);

/** FR-09 / FR-12: confirm, check in and track appointments; search + filters (web: /doctor/appointments). */
export default function DoctorAppointmentsScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const toast = useToast();
  const { user } = useSession();
  const { data, loading, error, reload } = useDoctorWorkspace(user?.id);
  const action = useDoctorAction(user?.id);
  const [tab, setTab] = useState<DoctorTab>(isTab(params.tab) ? params.tab : 'all');
  const [query, setQuery] = useState('');
  const [todayOnly, setTodayOnly] = useState(false);

  // Follow ?tab= when opened from the dashboard links (adjust state during render).
  const [lastParam, setLastParam] = useState(params.tab);
  if (params.tab !== lastParam) {
    setLastParam(params.tab);
    if (isTab(params.tab)) setTab(params.tab);
  }

  const views = data?.appointments ?? [];
  const items = filterDoctorAppointments(views, { tab, query, todayOnly });
  const counts = countTabs(views);
  const filtering = tab !== 'all' || !!query || todayOnly;

  async function quick(view: AppointmentView, act: DoctorAction) {
    const result = await action.run(view.appointment.id, act);
    if (!result.ok) toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    else if (act === 'start') router.push({ pathname: '/doctor/appointment/[id]', params: { id: view.appointment.id } });
  }

  function clearFilters() {
    setTab('all');
    setQuery('');
    setTodayOnly(false);
    router.setParams({ tab: undefined });
  }

  const header = (
    <View style={styles.header}>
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

  if (loading && !data) {
    return (
      <Screen>
        <View style={listContentStyle}>
          <SkeletonList count={4} height={100} />
        </View>
      </Screen>
    );
  }
  if (error) {
    return (
      <Screen>
        <View style={listContentStyle}>
          <ErrorState onRetry={reload} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <FlatList
        data={items}
        keyExtractor={(v) => v.appointment.id}
        ListHeaderComponent={header}
        contentContainerStyle={listContentStyle}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        renderItem={({ item }) => (
          <DoctorAppointmentRow
            view={item}
            otherOngoing={hasOtherOngoing(views, item.appointment.id)}
            busy={action.pendingId === item.appointment.id}
            onOpen={() => router.push({ pathname: '/doctor/appointment/[id]', params: { id: item.appointment.id } })}
            onAction={(act) => quick(item, act)}
          />
        )}
        ListEmptyComponent={
          <EmptyState
            icon="search-outline"
            title={filtering ? 'Không tìm thấy kết quả' : 'Chưa có dữ liệu'}
            description={filtering ? 'Thử đổi từ khóa hoặc bộ lọc.' : 'Các lịch hẹn của bạn sẽ hiển thị tại đây.'}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
});
