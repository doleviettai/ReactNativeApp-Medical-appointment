import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { Specialty } from '@/core/domain/types';
import { fmtDate } from '@/core/utils/format';
import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { specialtyRows } from '@/features/admin/model/admin-selectors';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { EmptyState } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const edit = (id?: string) => router.push({ pathname: '/admin/specialty-form', params: id ? { id } : {} });

/** Web: /admin/specialties. A specialty that still has doctors cannot be deleted. */
export default function AdminSpecialtiesScreen() {
  const toast = useToast();
  const { isDesktop } = useResponsiveLayout();
  const contentStyle = useListContentStyle();
  const { data, error, reload } = useAdminSnapshot();
  const remove = useAdminAction('adminDeleteSpecialty');
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<Specialty | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const rows = specialtyRows(data, query);

  const header = (
    <View style={styles.header}>
      <PageHeader
        titleInBar
        title="Chuyên khoa"
        subtitle={`${data.specialties.length} chuyên khoa đang quản lý`}
        action={<Button title="Thêm chuyên khoa" icon="add" onPress={() => edit()} />}
      />
      <TextField icon="search-outline" placeholder="Tìm chuyên khoa" value={query} onChangeText={setQuery} />
    </View>
  );

  const emptyEl = (
    <EmptyState
      title={query ? 'Không tìm thấy chuyên khoa' : 'Chưa có chuyên khoa'}
      action={!query ? <Button title="Thêm chuyên khoa" size="sm" onPress={() => edit()} /> : undefined}
    />
  );

  const tableColumns: DataTableColumn<(typeof rows)[number]>[] = [
    {
      key: 'name',
      header: 'Tên chuyên khoa',
      flex: 1.2,
      render: (item) => <ThemedText type="smallBold" numberOfLines={1}>{item.name}</ThemedText>,
    },
    {
      key: 'description',
      header: 'Mô tả',
      flex: 1.6,
      render: (item) => (
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
          {item.description || '—'}
        </ThemedText>
      ),
    },
    {
      key: 'doctors',
      header: 'Bác sĩ',
      width: 84,
      align: 'center',
      render: (item) => <ThemedText type="smallBold">{item.doctorCount}</ThemedText>,
    },
    {
      key: 'created',
      header: 'Ngày tạo',
      width: 112,
      render: (item) => <ThemedText type="small" themeColor="textSecondary">{fmtDate(item.created_at)}</ThemedText>,
    },
    {
      key: 'actions',
      header: 'Thao tác',
      width: 100,
      align: 'right',
      render: (item) => (
        <Pressable onPress={(e) => e.stopPropagation?.()}>
          <Button
            title="Xóa"
            icon="trash-outline"
            size="sm"
            variant="ghost"
            disabled={item.doctorCount > 0}
            onPress={() => setDeleting(item)}
            accessibilityLabel={`Xóa chuyên khoa ${item.name}`}
          />
        </Pressable>
      ),
    },
  ];

  return (
    <Screen>
      {isDesktop ? (
        <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
          {header}
          <DataTable
            data={rows}
            columns={tableColumns}
            keyExtractor={(s) => s.id}
            onRowPress={(item) => edit(item.id)}
            empty={emptyEl}
          />
        </ScrollView>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(s) => s.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={header}
          renderItem={({ item }) => (
            <Card
              onPress={() => edit(item.id)}
              style={styles.card}
              accessibilityLabel={`Sửa ${item.name}`}
              footer={
                item.doctorCount > 0 ? undefined : (
                  <Button
                    title="Xóa"
                    icon="trash-outline"
                    size="sm"
                    variant="secondary"
                    onPress={() => setDeleting(item)}
                    accessibilityLabel={`Xóa chuyên khoa ${item.name}`}
                    style={styles.remove}
                  />
                )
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
          ListEmptyComponent={emptyEl}
        />
      )}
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
  header: { gap: Spacing.md },
  card: { gap: Spacing.xs },
  remove: { alignSelf: 'flex-start', marginTop: Spacing.xs },
});
