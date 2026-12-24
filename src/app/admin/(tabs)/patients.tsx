import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import type { Gender } from '@/core/domain/types';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { EMPTY_STAT, filterPatients, patientStats } from '@/features/admin/model/admin-selectors';
import { PatientRow } from '@/features/admin/ui/admin-parts';
import { GENDER_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState } from '@/shared/ui/feedback';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

const GENDERS: Gender[] = ['male', 'female', 'other'];

/** Web: /admin/patients (CSV export is web-only and not ported). */
export default function AdminPatientsScreen() {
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

  return (
    <Screen>
      <FlatList
        data={list}
        keyExtractor={(p) => p.id}
        ListHeaderComponent={header}
        contentContainerStyle={listContentStyle}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        renderItem={({ item }) => (
          <PatientRow
            patient={item}
            stat={stats.get(item.id) ?? EMPTY_STAT}
            onPress={() => router.push({ pathname: '/admin/patient/[id]', params: { id: item.id } })}
          />
        )}
        ListEmptyComponent={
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
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.three - 4 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  flex: { flex: 1 },
});
