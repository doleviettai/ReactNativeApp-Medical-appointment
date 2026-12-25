import { router } from 'expo-router';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { useSpecialties } from '@/features/patient/hooks/use-patient';
import { useColumns } from '@/shared/hooks/use-columns';
import { Radius, Spacing, statusPalette, type StatusTone } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { IconTile } from '@/shared/ui/misc';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

const TONE_CYCLE: readonly StatusTone[] = ['info', 'success', 'purple', 'warning', 'danger', 'neutral'];

/** Web: /client/specialties. */
export default function SpecialtiesScreen() {
  const theme = useTheme();
  const columns = useColumns(3);
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = useSpecialties();

  if (loading && !data) {
    return (
      <Screen>
        <View style={contentStyle}>
          <SkeletonList count={3} height={180} />
        </View>
      </Screen>
    );
  }
  if (error) {
    return (
      <Screen>
        <View style={contentStyle}>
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
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        columnWrapperStyle={columns > 1 ? styles.columns : undefined}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        ListHeaderComponent={
          <ThemedText type="small" themeColor="textSecondary">
            Chọn chuyên khoa phù hợp để xem đội ngũ bác sĩ và khung giờ khám gần nhất.
          </ThemedText>
        }
        renderItem={({ item, index }) => {
          const palette = statusPalette(theme, TONE_CYCLE[index % TONE_CYCLE.length]);
          return (
            <View style={styles.cell}>
              <Card style={styles.card}>
                <View style={styles.top}>
                  <IconTile icon="pulse-outline" color={palette.dot} background={palette.bg} />
                  {item.doctorCount > 0 ? (
                    <View style={[styles.count, { backgroundColor: theme.surfaceSubtle }]}>
                      <Icon name="people-outline" size={14} color="textTertiary" />
                      <ThemedText type="caption" themeColor="textSecondary">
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
                  variant="soft"
                  iconRight="arrow-forward"
                  onPress={() => router.navigate({ pathname: '/client/doctors', params: { specialty: item.id } })}
                  fullWidth
                />
              </Card>
            </View>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            title="Chưa có chuyên khoa nào"
            description="Hiện tại hệ thống chưa cập nhật danh mục chuyên khoa khám bệnh."
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  columns: { gap: Spacing.lg },
  cell: { flex: 1 },
  card: { gap: Spacing.md, flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  count: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs,
  },
  flex: { flex: 1 },
});
