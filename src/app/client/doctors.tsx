import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { useDoctors, useDoctorsAvailability, useSpecialties } from '@/features/patient/hooks/use-patient';
import { filterDoctors } from '@/features/patient/model/patient-selectors';
import { DoctorListCard } from '@/features/patient/ui/doctor-card';
import { useColumns } from '@/shared/hooks/use-columns';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

/** FR-05: doctor list with search + specialty filter + live availability pill (web: /client/doctors?specialty=…). */
export default function DoctorsScreen() {
  const params = useLocalSearchParams<{ specialty?: string }>();
  const columns = useColumns(3);
  const contentStyle = useListContentStyle();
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

  const doctorIds = useMemo(() => (doctors.data ?? []).map((c) => c.doctor.id), [doctors.data]);
  const availability = useDoctorsAvailability(doctorIds);

  const filtered = filterDoctors(doctors.data ?? [], specialty, query);
  const filtering = !!query || specialty !== 'all';

  const header = (
    <View style={styles.header}>
      <PageHeader
        titleInBar
        title="Đội ngũ bác sĩ"
        subtitle="Tìm kiếm theo tên hoặc chuyên khoa để đặt lịch nhanh"
        action={
          <Button
            title="Đặt lịch khám"
            icon="add-circle-outline"
            size="md"
            onPress={() => router.navigate('/client/booking')}
          />
        }
      />
      <TextField
        icon="search-outline"
        placeholder="Tìm tên bác sĩ hoặc chuyên khoa"
        value={query}
        onChangeText={setQuery}
        returnKeyType="search"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      {/* Wrapped so every specialty is visible without horizontal swiping. */}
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
      {doctors.data ? (
        <View style={styles.resultRow}>
          <ThemedText type="small" themeColor="textSecondary">
            Hiển thị <ThemedText type="smallBold">{filtered.length}</ThemedText> bác sĩ
          </ThemedText>
          {filtering ? (
            <Button
              title="Xóa lọc"
              variant="ghost"
              size="sm"
              onPress={() => {
                setQuery('');
                setSpecialty('all');
                router.setParams({ specialty: undefined });
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen>
      {doctors.loading && !doctors.data ? (
        <View style={contentStyle}>
          {header}
          <SkeletonList count={3} height={210} />
        </View>
      ) : doctors.error ? (
        <View style={contentStyle}>
          <ErrorState onRetry={doctors.reload} />
        </View>
      ) : (
        <FlatList
          key={`cols-${columns}`}
          data={filtered}
          numColumns={columns}
          keyExtractor={(c) => c.doctor.id}
          ListHeaderComponent={header}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentStyle}
          columnWrapperStyle={columns > 1 ? styles.columns : undefined}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={doctors.loading}
              onRefresh={() => {
                doctors.reload();
                availability.reload();
              }}
            />
          }
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <DoctorListCard
                card={item}
                availability={availability.data?.[item.doctor.id]}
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
                  ? 'Thử điều chỉnh lại chuyên khoa hoặc từ khóa tìm kiếm.'
                  : 'Hiện chưa có bác sĩ nào trong hệ thống.'
              }
              action={
                filtering ? (
                  <Button
                    title="Xóa bộ lọc"
                    variant="secondary"
                    size="md"
                    onPress={() => {
                      setQuery('');
                      setSpecialty('all');
                      router.setParams({ specialty: undefined });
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
  header: { gap: Spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  resultRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  columns: { gap: Spacing.lg },
  cell: { flex: 1 },
});
