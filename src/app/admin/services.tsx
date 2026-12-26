import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { fmtVND, searchText } from '@/core/utils/format';
import { useMedicalServices } from '@/features/billing/hooks/use-billing';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { EmptyState } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

const edit = (id?: string) => router.push({ pathname: '/admin/service-form', params: id ? { id } : {} });

/** Price list of technical services. The consultation fee is set per doctor. */
export default function AdminServicesScreen() {
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = useMedicalServices(true);
  const [query, setQuery] = useState('');

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const q = searchText(query);
  const rows = data.filter((s) => !q || searchText(`${s.name} ${s.description}`).includes(q));

  return (
    <Screen>
      <FlatList
        data={rows}
        keyExtractor={(s) => s.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <PageHeader
              titleInBar
              title="Bảng giá dịch vụ"
              subtitle="Siêu âm, xét nghiệm… Giá khám được đặt riêng cho từng bác sĩ."
              action={<Button title="Thêm dịch vụ" icon="add" onPress={() => edit()} />}
            />
            <TextField icon="search-outline" placeholder="Tìm dịch vụ" value={query} onChangeText={setQuery} autoCorrect={false} />
          </View>
        }
        renderItem={({ item }) => (
          <Card style={styles.row} onPress={() => edit(item.id)} accessibilityLabel={`Sửa ${item.name}, ${fmtVND(item.price)}`}>
            <View style={styles.flex}>
              <ThemedText type="heading">{item.name}</ThemedText>
              {item.description ? (
                <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
                  {item.description}
                </ThemedText>
              ) : null}
              {item.is_active ? null : <Chip label="Ngừng áp dụng" tone="neutral" />}
            </View>
            <ThemedText type="heading" themeColor={item.is_active ? 'primary' : 'textTertiary'}>
              {item.price === 0 ? 'Miễn phí' : fmtVND(item.price)}
            </ThemedText>
          </Card>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="pricetags-outline"
            title={query ? 'Không tìm thấy dịch vụ' : 'Chưa có dịch vụ nào'}
            description={query ? undefined : 'Thêm dịch vụ và giá để bác sĩ chỉ định trong lúc khám.'}
            action={query ? undefined : <Button title="Thêm dịch vụ" size="sm" onPress={() => edit()} />}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  flex: { flex: 1, gap: Spacing.xs },
});
