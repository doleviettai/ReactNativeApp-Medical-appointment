import { router } from 'expo-router';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { useSpecialties } from '@/features/patient/hooks/use-patient';
import { useColumns } from '@/shared/hooks/use-columns';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { IconTile } from '@/shared/ui/misc';
import { listContentStyle, Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

const COLOR_THEMES = [
  { color: '#2563EB', bg: '#EFF6FF' },
  { color: '#0D9488', bg: '#F0FDFA' },
  { color: '#E11D48', bg: '#FFF1F2' },
  { color: '#D97706', bg: '#FFFBEB' },
  { color: '#7C3AED', bg: '#F5F3FF' },
  { color: '#4F46E5', bg: '#EEF2FF' },
];

/** Web: /client/specialties. */
export default function SpecialtiesScreen() {
  const theme = useTheme();
  const columns = useColumns();
  const { data, loading, error, reload } = useSpecialties();

  if (loading && !data) {
    return (
      <Screen>
        <View style={listContentStyle}>
          <SkeletonList count={3} height={180} />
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
        key={`cols-${columns}`}
        data={data ?? []}
        numColumns={columns}
        keyExtractor={(s) => s.id}
        contentContainerStyle={listContentStyle}
        columnWrapperStyle={columns > 1 ? styles.columns : undefined}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        ListHeaderComponent={
          <ThemedText type="small" themeColor="textSecondary">
            Các chuyên khoa y tế hàng đầu với hệ thống trang thiết bị hiện đại và đội ngũ chuyên gia tận tâm
          </ThemedText>
        }
        renderItem={({ item, index }) => {
          const c = COLOR_THEMES[index % COLOR_THEMES.length];
          return (
            <View style={styles.cell}>
              <Card style={styles.card}>
                <View style={styles.top}>
                  <IconTile icon="pulse-outline" color={c.color} background={c.bg} />
                  {item.doctorCount > 0 ? (
                    <View style={[styles.count, { backgroundColor: theme.backgroundElement }]}>
                      <Icon name="people-outline" size={13} color="textTertiary" />
                      <ThemedText type="small" themeColor="textSecondary">
                        {item.doctorCount} bác sĩ
                      </ThemedText>
                    </View>
                  ) : null}
                </View>
                <ThemedText type="subtitle">{item.name}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary" numberOfLines={3} style={styles.flex}>
                  {item.description || 'Chuyên khoa khám, tư vấn và điều trị toàn diện với tiêu chuẩn y khoa chất lượng cao.'}
                </ThemedText>
                <Button
                  title="Xem danh sách bác sĩ"
                  variant="secondary"
                  iconRight="arrow-forward"
                  onPress={() => router.navigate({ pathname: '/client/doctors', params: { specialty: item.id } })}
                  fullWidth
                />
              </Card>
            </View>
          );
        }}
        ListEmptyComponent={
          <EmptyState title="Chưa có chuyên khoa nào" description="Hiện tại hệ thống chưa cập nhật danh mục chuyên khoa khám bệnh." />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  columns: { gap: Spacing.three },
  cell: { flex: 1 },
  card: { gap: Spacing.three, flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  count: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: Radius.full, paddingHorizontal: Spacing.two + 2, paddingVertical: 4 },
  flex: { flex: 1 },
});
