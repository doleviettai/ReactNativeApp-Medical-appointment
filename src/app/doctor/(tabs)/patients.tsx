import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { ageOf, fmtDate } from '@/core/utils/format';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { doctorPatients, filterDoctorPatients } from '@/features/doctor/model/insights';
import { useColumns } from '@/shared/hooks/use-columns';
import { GENDER_LABEL } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Avatar } from '@/shared/ui/avatar';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { EmptyState } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

/** Web: doctor PatientsView — everyone who has booked with this doctor. */
export default function DoctorPatientsScreen() {
  const { user } = useSession();
  const columns = useColumns(2);
  const contentStyle = useListContentStyle();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  const [query, setQuery] = useState('');
  const [upcoming, setUpcoming] = useState(false);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const all = doctorPatients(data.appointments);
  const rows = filterDoctorPatients(all, query, upcoming);

  return (
    <Screen>
      <FlatList
        key={`cols-${columns}`}
        data={rows}
        numColumns={columns}
        keyExtractor={(r) => r.patient.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        columnWrapperStyle={columns > 1 ? styles.columns : undefined}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.header}>
            <PageHeader
              titleInBar
              title="Bệnh nhân của tôi"
              subtitle={`${all.length} bệnh nhân đã đặt lịch khám với bạn`}
            />
            <TextField icon="search-outline" placeholder="Tìm theo tên hoặc số điện thoại" value={query} onChangeText={setQuery} />
            <View style={styles.chips}>
              <FilterChip label="Tất cả" count={all.length} selected={!upcoming} onPress={() => setUpcoming(false)} />
              <FilterChip
                label="Có lịch sắp tới"
                count={all.filter((r) => r.nextVisit).length}
                selected={upcoming}
                onPress={() => setUpcoming(true)}
              />
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const age = ageOf(item.patient.date_of_birth);
          return (
            <View style={styles.cell}>
              <Card
                onPress={() => router.push({ pathname: '/doctor/patient/[id]', params: { id: item.patient.id } })}
                style={styles.card}
                accessibilityLabel={`Hồ sơ ${item.patient.full_name}`}>
                <View style={styles.row}>
                  <Avatar name={item.patient.full_name} url={item.patient.avatar_url} size={42} />
                  <View style={styles.flex}>
                    <ThemedText type="smallBold" numberOfLines={1}>
                      {item.patient.full_name || 'Chưa cập nhật họ tên'}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {GENDER_LABEL[item.patient.gender]}
                      {age !== null ? ` · ${age} tuổi` : ''}
                      {item.patient.phone ? ` · ${item.patient.phone}` : ''}
                    </ThemedText>
                  </View>
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  <ThemedText type="smallBold">{item.visits}</ThemedText> lần hẹn · {item.completed} hoàn thành
                  {item.lastVisit ? ` · Gần nhất ${fmtDate(item.lastVisit)}` : ''}
                </ThemedText>
                {item.nextVisit ? (
                  <ThemedText type="smallBold" themeColor="primary">
                    Lịch sắp tới: {fmtDate(item.nextVisit)}
                  </ThemedText>
                ) : null}
              </Card>
            </View>
          );
        }}
        ListEmptyComponent={
          <EmptyState icon="people-outline" title={query ? 'Không tìm thấy bệnh nhân' : 'Chưa có bệnh nhân'} description="Bệnh nhân sẽ xuất hiện khi họ đặt lịch với bạn." />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  columns: { gap: Spacing.lg },
  cell: { flex: 1, minWidth: 0 },
  card: { gap: Spacing.sm, flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  flex: { flex: 1, minWidth: 0, gap: 2 },
});
