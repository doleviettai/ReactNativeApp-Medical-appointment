import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import type { Specialty } from '@/core/domain/types';
import { fmtDate } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { specialtyRows } from '@/features/admin/model/admin-selectors';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState } from '@/shared/ui/feedback';
import { listContentStyle, Screen, ScreenFallback } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const edit = (id?: string) => router.push({ pathname: '/admin/specialty-form', params: id ? { id } : {} });

/** Web: /admin/specialties. A specialty that still has doctors cannot be deleted. */
export default function AdminSpecialtiesScreen() {
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const remove = useAdminAction('adminDeleteSpecialty');
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<Specialty | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const rows = specialtyRows(data, query);

  return (
    <Screen>
      <FlatList
        data={rows}
        keyExtractor={(s) => s.id}
        contentContainerStyle={listContentStyle}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.between}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
                <ThemedText type="smallBold">{data.specialties.length}</ThemedText> chuyên khoa
              </ThemedText>
              <Button title="Thêm chuyên khoa" icon="add" size="sm" onPress={() => edit()} />
            </View>
            <TextField icon="search-outline" placeholder="Tìm chuyên khoa" value={query} onChangeText={setQuery} />
          </View>
        }
        renderItem={({ item }) => (
          <Card
            onPress={() => edit(item.id)}
            style={styles.card}
            accessibilityLabel={`Sửa ${item.name}`}
            footer={
              <Button
                title="Xóa"
                icon="trash-outline"
                size="sm"
                variant="ghost"
                disabled={item.doctorCount > 0}
                onPress={() => setDeleting(item)}
                accessibilityLabel={`Xóa chuyên khoa ${item.name}`}
              />
            }>
            <ThemedText type="heading">{item.name}</ThemedText>
            {item.description ? (
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
                {item.description}
              </ThemedText>
            ) : null}
            <ThemedText type="small" themeColor="textTertiary">
              <ThemedText type="smallBold">{item.doctorCount}</ThemedText> bác sĩ · Tạo {fmtDate(item.created_at)}
              {item.doctorCount > 0 ? ' · Không thể xóa khi còn bác sĩ' : ''}
            </ThemedText>
          </Card>
        )}
        ListEmptyComponent={
          <EmptyState
            title={query ? 'Không tìm thấy chuyên khoa' : 'Chưa có chuyên khoa'}
            action={!query ? <Button title="Thêm chuyên khoa" size="sm" onPress={() => edit()} /> : undefined}
          />
        }
      />
      <ConfirmDialog
        open={!!deleting}
        tone="danger"
        title="Xóa chuyên khoa"
        message={`Xóa chuyên khoa ${deleting?.name ?? ''}? Thao tác không thể hoàn tác.`}
        confirmLabel="Xóa"
        loading={remove.busy}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          const target = deleting;
          if (!target) return;
          const r = await remove.run(target.id);
          if (r.ok) toast({ tone: 'success', title: `Đã xóa ${target.name}` });
          else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
          setDeleting(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.three - 4 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  flex: { flex: 1 },
  card: { gap: Spacing.one + 2 },
});
