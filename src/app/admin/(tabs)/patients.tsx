import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { Gender, Profile } from '@/core/domain/types';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { EMPTY_STAT, filterPatients, patientStats } from '@/features/admin/model/admin-selectors';
import { PatientRow } from '@/features/admin/ui/admin-parts';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { GENDER_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Chip, FilterChip } from '@/shared/ui/chip';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { EmptyState } from '@/shared/ui/feedback';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

const GENDERS: Gender[] = ['male', 'female', 'other'];

/**
 * Web: /admin/patients.
 * - Desktop (>= 1024px): Aligned DataTable with visit & no-show counts.
 * - Mobile / Tablet (< 1024px): Compact PatientRow cards.
 */
export default function AdminPatientsScreen() {
  const { isDesktop } = useResponsiveLayout();
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = useAdminSnapshot();
  const [query, setQuery] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [risk, setRisk] = useState(false);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;

  const stats = patientStats(data.appointments);
  const total = data.profiles.filter((p) => p.role === 'patient').length;
  const list = filterPatients(data.profiles, stats, { query, gender, risk });
  const filtering = !!query || !!gender || risk;
  const clear = () => {
    setQuery('');
    setGender('');
    setRisk(false);
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.between}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
          <ThemedText type="smallBold">{total}</ThemedText> hồ sơ bệnh nhân
        </ThemedText>
        <Button title="Thêm bệnh nhân" icon="person-add-outline" size="sm" onPress={() => router.push('/admin/patient-form')} />
      </View>
      <TextField icon="search-outline" placeholder="Tên, SĐT hoặc email" value={query} onChangeText={setQuery} autoCorrect={false} />
      <View style={styles.wrap}>
        <FilterChip label="Mọi giới tính" selected={!gender} onPress={() => setGender('')} />
        {GENDERS.map((g) => (
          <FilterChip key={g} label={GENDER_LABEL[g]} selected={gender === g} onPress={() => setGender(g)} />
        ))}
        <FilterChip label="Vắng mặt từ 2 lần" selected={risk} onPress={() => setRisk((v) => !v)} />
      </View>
      {filtering ? (
        <View style={styles.between}>
          <ThemedText type="small" themeColor="textSecondary">
            {list.length} kết quả
          </ThemedText>
          <Button title="Xóa bộ lọc" size="sm" variant="ghost" onPress={clear} />
        </View>
      ) : null}
    </View>
  );

  const emptyEl = (
    <EmptyState
      icon={filtering ? 'search-outline' : 'people-outline'}
      title={filtering ? 'Không tìm thấy bệnh nhân' : 'Chưa có bệnh nhân'}
      action={
        filtering ? (
          <Button title="Xóa bộ lọc" size="sm" variant="secondary" onPress={clear} />
        ) : (
          <Button title="Thêm bệnh nhân" size="sm" onPress={() => router.push('/admin/patient-form')} />
        )
      }
    />
  );

  const tableColumns: DataTableColumn<Profile>[] = [
    {
      key: 'name',
      header: 'Bệnh nhân',
      flex: 1.5,
      render: (p) => (
        <View style={styles.personCell}>
          <Avatar name={p.full_name} url={p.avatar_url} size={36} />
          <View style={styles.flex}>
            <ThemedText type="smallBold" numberOfLines={1}>
              {p.full_name}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
              {p.email || 'Chưa có email'}
            </ThemedText>
          </View>
        </View>
      ),
    },
    {
      key: 'phone',
      header: 'Số điện thoại',
      width: 140,
      render: (p) => <ThemedText type="small">{p.phone || '—'}</ThemedText>,
    },
    {
      key: 'gender',
      header: 'Giới tính',
      width: 110,
      render: (p) => <ThemedText type="small">{GENDER_LABEL[p.gender]}</ThemedText>,
    },
    {
      key: 'total',
      header: 'Tổng lịch',
      width: 96,
      align: 'center',
      render: (p) => <ThemedText type="smallBold">{(stats.get(p.id) ?? EMPTY_STAT).count}</ThemedText>,
    },
    {
      key: 'completed',
      header: 'Hoàn thành',
      width: 108,
      align: 'center',
      render: (p) => (
        <ThemedText type="smallBold" themeColor="success">
          {(stats.get(p.id) ?? EMPTY_STAT).completed}
        </ThemedText>
      ),
    },
    {
      key: 'noShow',
      header: 'Vắng mặt',
      width: 110,
      align: 'center',
      render: (p) => {
        const noShow = (stats.get(p.id) ?? EMPTY_STAT).noShow;
        return noShow >= 2 ? (
          <Chip label={`${noShow} lần`} tone="danger" />
        ) : (
          <ThemedText type="small" themeColor="textSecondary">
            {noShow}
          </ThemedText>
        );
      },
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
            keyExtractor={(p) => p.id}
            onRowPress={(p) => router.push({ pathname: '/admin/patient/[id]', params: { id: p.id } })}
            empty={emptyEl}
          />
        </ScrollView>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(p) => p.id}
          ListHeaderComponent={header}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
          renderItem={({ item }) => (
            <PatientRow
              patient={item}
              stat={stats.get(item.id) ?? EMPTY_STAT}
              onPress={() => router.push({ pathname: '/admin/patient/[id]', params: { id: item.id } })}
            />
          )}
          ListEmptyComponent={emptyEl}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  personCell: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
