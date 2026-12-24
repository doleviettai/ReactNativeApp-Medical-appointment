import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { useDoctors, useSpecialties } from '@/features/patient/hooks/use-patient';
import { filterDoctors } from '@/features/patient/model/patient-selectors';
import { DoctorListCard } from '@/features/patient/ui/doctor-card';
import { useColumns } from '@/shared/hooks/use-columns';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { FilterChip } from '@/shared/ui/chip';
import { listContentStyle, Screen } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';

/** FR-05: doctor list with search + specialty filter (web: /client/doctors?specialty=…). */
export default function DoctorsScreen() {
  const params = useLocalSearchParams<{ specialty?: string }>();
  const columns = useColumns();
  const doctors = useDoctors();
  const specialties = useSpecialties();
  const [query, setQuery] = useState('');
  const [specialty, setSpecialty] = useState(params.specialty ?? 'all');

  // Follow the URL param when navigating here from "Chuyên khoa" (adjust state during render, no effect).
  const [lastParam, setLastParam] = useState(params.specialty);
  if (params.specialty !== lastParam) {
    setLastParam(params.specialty);
    setSpecialty(params.specialty ?? 'all');
  }

  const filtered = filterDoctors(doctors.data ?? [], specialty, query);
  const filtering = !!query || specialty !== 'all';

  const header = (
    <View style={styles.header}>
      <TextField
        icon="search-outline"
        placeholder="Tìm tên bác sĩ hoặc chuyên khoa"
        value={query}
        onChangeText={setQuery}
        returnKeyType="search"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      {/* Wrapped (not a horizontal scroller) so every specialty is visible without swiping. */}
      <View style={styles.chips}>
        {[{ id: 'all', name: 'Tất cả' }, ...(specialties.data ?? [])].map((s) => (
          <FilterChip
            key={s.id}
            label={s.name}
            selected={specialty === s.id}
            onPress={() => {
              setSpecialty(s.id);
              router.setParams({ specialty: s.id === 'all' ? undefined : s.id });
            }}
          />
        ))}
      </View>
    </View>
  );

  return (
    <Screen>
      {doctors.loading && !doctors.data ? (
        <View style={listContentStyle}>
          {header}
          <SkeletonList count={3} height={220} />
        </View>
      ) : doctors.error ? (
        <View style={listContentStyle}>
          <ErrorState onRetry={doctors.reload} />
        </View>
      ) : (
        <FlatList
          key={`cols-${columns}`}
          data={filtered}
          numColumns={columns}
          keyExtractor={(c) => c.doctor.id}
          ListHeaderComponent={header}
          contentContainerStyle={listContentStyle}
          columnWrapperStyle={columns > 1 ? styles.columns : undefined}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={doctors.loading} onRefresh={doctors.reload} />}
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <DoctorListCard
                card={item}
                onDetail={() => router.push({ pathname: '/client/doctor/[id]', params: { id: item.doctor.id } })}
                onBook={() => router.navigate({ pathname: '/client/booking', params: { doctorId: item.doctor.id } })}
              />
            </View>
          )}
          ListEmptyComponent={
            <EmptyState
              icon={filtering ? 'search-outline' : 'people-outline'}
              title="Không tìm thấy bác sĩ phù hợp"
              description={
                filtering
                  ? 'Vui lòng thử điều chỉnh lại bộ lọc chuyên khoa hoặc từ khóa tìm kiếm.'
                  : 'Hiện chưa có bác sĩ nào trong hệ thống.'
              }
              action={
                filtering ? (
                  <Button
                    title="Xóa bộ lọc tìm kiếm"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      setQuery('');
                      setSpecialty('all');
                    }}
                  />
                ) : undefined
              }
            />
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.three },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  columns: { gap: Spacing.three },
  cell: { flex: 1 },
});
