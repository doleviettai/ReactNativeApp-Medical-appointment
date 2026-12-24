import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import type { DoctorCard } from '@/core/domain/types';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { filterDoctors, upcomingByDoctor, type ActiveFilter } from '@/features/admin/model/admin-selectors';
import { AdminDoctorCard } from '@/features/admin/ui/admin-parts';
import { useColumns } from '@/shared/hooks/use-columns';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState } from '@/shared/ui/feedback';
import { FilterBar } from '@/shared/ui/misc';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: /admin/doctors (card view; the table view is not needed on narrow screens). */
export default function AdminDoctorsScreen() {
  const toast = useToast();
  const columns = useColumns();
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
      <View style={styles.between}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
          <ThemedText type="smallBold">{activeCount}</ThemedText> đang hoạt động / {data.doctors.length} bác sĩ
        </ThemedText>
        <Button title="Thêm bác sĩ" icon="add" size="sm" onPress={() => router.push('/admin/doctor-form')} />
      </View>
      <TextField icon="search-outline" placeholder="Tìm tên bác sĩ hoặc phòng" value={query} onChangeText={setQuery} autoCorrect={false} />
      <SelectField
        value={specialtyId}
        onChange={(v) => setSpecialtyId(v === '__all' ? '' : v)}
        placeholder="Tất cả chuyên khoa"
        options={[{ value: '__all', label: 'Tất cả chuyên khoa' }, ...data.specialties.map((s) => ({ value: s.id, label: s.name }))]}
      />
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

  return (
    <Screen>
      <FlatList
        key={columns}
        data={list}
        numColumns={columns}
        keyExtractor={(d) => d.doctor.id}
        ListHeaderComponent={header}
        contentContainerStyle={listContentStyle}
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
        ListEmptyComponent={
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
        }
      />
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
  header: { gap: Spacing.three - 4 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  flex: { flex: 1 },
  columns: { gap: Spacing.three },
});
