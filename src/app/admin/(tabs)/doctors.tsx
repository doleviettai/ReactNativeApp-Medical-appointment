import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, View } from 'react-native';

import type { DoctorCard } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { filterDoctors, upcomingByDoctor, type ActiveFilter } from '@/features/admin/model/admin-selectors';
import { AdminDoctorCard } from '@/features/admin/ui/admin-parts';
import { useColumns } from '@/shared/hooks/use-columns';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Chip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { EmptyState } from '@/shared/ui/feedback';
import { FilterBar } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/**
 * Web: /admin/doctors.
 * - Desktop (>= 1024px): Aligned DataTable with quick active toggle.
 * - Mobile / Tablet (< 1024px): Responsive 1–2 column Cards.
 */
export default function AdminDoctorsScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const columns = useColumns(2);
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = useAdminSnapshot();
  const setActive = useAdminAction('adminSetDoctorActive');
  const [query, setQuery] = useState('');
  const [specialtyId, setSpecialtyId] = useState('');
  const [active, setActiveFilter] = useState<ActiveFilter>('all');
  const [deactivate, setDeactivate] = useState<DoctorCard | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;

  const upcoming = upcomingByDoctor(data.appointments);
  const list = filterDoctors(data.doctors, { query, specialtyId, active });
  const filtering = !!query || !!specialtyId || active !== 'all';
  const activeCount = data.doctors.filter((d) => d.doctor.is_active).length;

  async function toggle(card: DoctorCard, next: boolean) {
    if (!next) return setDeactivate(card);
    const r = await setActive.run(card.doctor.id, true);
    if (r.ok) toast({ tone: 'success', title: `Đã kích hoạt ${card.profile.full_name}` });
    else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
  }

  const header = (
    <View style={styles.header}>
      <PageHeader
        titleInBar
        title="Quản lý bác sĩ"
        subtitle={`${activeCount} đang hoạt động / ${data.doctors.length} bác sĩ`}
        action={<Button title="Thêm bác sĩ" icon="add" onPress={() => router.push('/admin/doctor-form')} />}
      />
      <View style={isDesktop ? styles.filterRow : styles.header}>
        <View style={styles.flex}>
          <TextField icon="search-outline" placeholder="Tìm tên bác sĩ hoặc phòng" value={query} onChangeText={setQuery} autoCorrect={false} />
        </View>
        <View style={isDesktop ? styles.specialtySelect : undefined}>
          <SelectField
            value={specialtyId}
            onChange={(v) => setSpecialtyId(v === '__all' ? '' : v)}
            placeholder="Tất cả chuyên khoa"
            options={[{ value: '__all', label: 'Tất cả chuyên khoa' }, ...data.specialties.map((s) => ({ value: s.id, label: s.name }))]}
          />
        </View>
      </View>
      <FilterBar
        value={active}
        onChange={setActiveFilter}
        options={[
          { id: 'all', label: 'Tất cả' },
          { id: 'active', label: 'Đang hoạt động' },
          { id: 'inactive', label: 'Ngừng hoạt động' },
        ]}
      />
    </View>
  );

  const emptyEl = (
    <EmptyState
      icon={filtering ? 'search-outline' : 'medkit-outline'}
      title={filtering ? 'Không tìm thấy bác sĩ' : 'Chưa có bác sĩ'}
      action={
        filtering ? (
          <Button
            title="Xóa bộ lọc"
            size="sm"
            variant="secondary"
            onPress={() => {
              setQuery('');
              setSpecialtyId('');
              setActiveFilter('all');
            }}
          />
        ) : (
          <Button title="Thêm bác sĩ" size="sm" onPress={() => router.push('/admin/doctor-form')} />
        )
      }
    />
  );

  const tableColumns: DataTableColumn<DoctorCard>[] = [
    {
      key: 'doctor',
      header: 'Bác sĩ',
      flex: 1.6,
      render: (item) => (
        <View style={styles.personCell}>
          <Avatar name={item.profile.full_name} url={item.profile.avatar_url} size={36} />
          <View style={styles.flex}>
            <ThemedText type="smallBold" numberOfLines={1}>
              {item.profile.full_name}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              {item.profile.phone || item.profile.email}
            </ThemedText>
          </View>
        </View>
      ),
    },
    {
      key: 'specialty',
      header: 'Chuyên khoa',
      flex: 1.1,
      render: (item) => (item.specialty ? <Chip label={item.specialty.name} /> : <ThemedText type="small">—</ThemedText>),
    },
    {
      key: 'room',
      header: 'Phòng',
      width: 84,
      render: (item) => <ThemedText type="small" numberOfLines={1}>{item.doctor.room || '—'}</ThemedText>,
    },
    {
      key: 'fee',
      header: 'Giá khám',
      width: 112,
      align: 'right',
      render: (item) => (
        <ThemedText type="smallBold" themeColor="primary" numberOfLines={1}>
          {fmtVND(item.doctor.consultation_fee)}
        </ThemedText>
      ),
    },
    {
      key: 'upcoming',
      header: 'Sắp tới',
      width: 84,
      align: 'center',
      render: (item) => <ThemedText type="smallBold">{upcoming.get(item.doctor.id) ?? 0}</ThemedText>,
    },
    {
      key: 'active',
      header: 'Hoạt động',
      width: 84,
      align: 'center',
      render: (item) => (
        <Pressable onPress={(e) => e.stopPropagation?.()}>
          <Switch
            value={item.doctor.is_active}
            disabled={setActive.busy}
            onValueChange={(v) => toggle(item, v)}
            trackColor={{ false: theme.border, true: theme.primarySoft }}
            thumbColor={item.doctor.is_active ? theme.primary : theme.textTertiary}
            accessibilityLabel={`Trạng thái hoạt động của ${item.profile.full_name}`}
          />
        </Pressable>
      ),
    },
  ];

  return (
    <Screen>
      {isDesktop ? (
        <ScrollView
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}>
          {header}
          <DataTable
            data={list}
            columns={tableColumns}
            keyExtractor={(d) => d.doctor.id}
            onRowPress={(item) => router.push({ pathname: '/admin/doctor/[id]', params: { id: item.doctor.id } })}
            empty={emptyEl}
          />
        </ScrollView>
      ) : (
        <FlatList
          key={columns}
          data={list}
          numColumns={columns}
          keyExtractor={(d) => d.doctor.id}
          ListHeaderComponent={header}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentStyle}
          columnWrapperStyle={columns > 1 ? styles.columns : undefined}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
          renderItem={({ item }) => (
            <View style={styles.flex}>
              <AdminDoctorCard
                card={item}
                upcoming={upcoming.get(item.doctor.id) ?? 0}
                onPress={() => router.push({ pathname: '/admin/doctor/[id]', params: { id: item.doctor.id } })}
                onToggleActive={(v) => toggle(item, v)}
              />
            </View>
          )}
          ListEmptyComponent={emptyEl}
        />
      )}
      <ConfirmDialog
        open={!!deactivate}
        tone="danger"
        title="Ngừng hoạt động bác sĩ"
        message={`${deactivate?.profile.full_name ?? ''} sẽ không còn nhận lịch mới. Lịch hẹn hiện tại vẫn được giữ nguyên.`}
        confirmLabel="Ngừng hoạt động"
        loading={setActive.busy}
        onClose={() => setDeactivate(null)}
        onConfirm={async () => {
          const target = deactivate;
          if (!target) return;
          const r = await setActive.run(target.doctor.id, false);
          if (r.ok) toast({ tone: 'success', title: `Đã ngừng hoạt động ${target.profile.full_name}` });
          else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
          setDeactivate(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  filterRow: { flexDirection: 'row', gap: Spacing.md, alignItems: 'center' },
  specialtySelect: { width: 260 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  personCell: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
  columns: { gap: Spacing.lg },
});
