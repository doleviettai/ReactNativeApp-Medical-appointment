import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { paginateList } from '@/core/domain/indoor-admin-filters';
import type { IndoorMapChangeHistory, IndoorMapStatus, IndoorMapVersion } from '@/core/domain/indoor-types';
import { fmtDateTime, searchText } from '@/core/utils/format';
import { INDOOR_STATUS_LABEL } from '@/features/indoor/ui/indoor-labels';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ActionMenu } from '@/shared/ui/action-menu';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState } from '@/shared/ui/feedback';
import { SelectField } from '@/shared/ui/select-field';
import { StatusBadge } from '@/shared/ui/status-badge';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Section 9 – Redesigned Map Versions & Audit History Tab.
 */
export function AdminIndoorVersionsTab({
  versions,
  history,
  activeVersionId,
  busyKey,
  creatingDraft,
  onCreateDraft,
  onOpenEditor,
  onCloneVersion,
  onCompareWithPublished,
  onRequestUnpublish,
  onRequestRollback,
  onRequestDelete,
}: {
  versions: readonly IndoorMapVersion[];
  history: readonly IndoorMapChangeHistory[];
  activeVersionId?: string;
  busyKey: string | null;
  creatingDraft: boolean;
  onCreateDraft: () => void;
  onOpenEditor: (version: IndoorMapVersion) => void;
  onCloneVersion: (version: IndoorMapVersion) => void;
  onCompareWithPublished: (versionId: string) => void;
  onRequestUnpublish: (version: IndoorMapVersion) => void;
  onRequestRollback: (version: IndoorMapVersion) => void;
  onRequestDelete: (version: IndoorMapVersion) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | IndoorMapStatus>('all');
  const [page, setPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);

  const hasPublished = useMemo(() => versions.some((v) => v.status === 'published'), [versions]);

  const filtered = useMemo(() => {
    const q = searchText(query);
    return versions.filter((v) => {
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (q && !searchText(`v${v.version_number} ${v.title} ${v.notes}`).includes(q)) return false;
      return true;
    });
  }, [versions, query, statusFilter]);

  const paged = useMemo(() => paginateList(filtered, page, 8), [filtered, page]);
  const pagedHistory = useMemo(() => paginateList(history, historyPage, 10), [history, historyPage]);

  return (
    <View style={styles.section}>
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Phiên bản bản đồ ({filtered.length}/{versions.length})</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Quản lý bản nháp, bản chính thức đang phục vụ bệnh nhân và các phiên bản lưu trữ để khôi phục nhanh.
            </ThemedText>
          </View>
          <Button
            title="Tạo bản nháp mới"
            icon="add-circle-outline"
            size="sm"
            loading={creatingDraft}
            onPress={onCreateDraft}
          />
        </View>

        <View style={styles.filterRow}>
          <View style={styles.filterWide}>
            <TextField
              label="Tìm phiên bản"
              icon="search-outline"
              value={query}
              onChangeText={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Số phiên bản, tiêu đề, ghi chú…"
            />
          </View>
          <View style={styles.filterCompact}>
            <SelectField
              label="Trạng thái"
              value={statusFilter}
              onChange={(v) => {
                setStatusFilter(v as 'all' | IndoorMapStatus);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'Tất cả trạng thái' },
                { value: 'published', label: 'Đã xuất bản chính thức' },
                { value: 'saved', label: 'Đã lưu (chưa xuất bản)' },
                { value: 'draft', label: 'Bản nháp' },
                { value: 'archived', label: 'Đã lưu trữ' },
              ]}
            />
          </View>
        </View>

        {paged.items.length === 0 ? (
          <EmptyState icon="time-outline" title="Không có phiên bản phù hợp" description="Thử đổi bộ lọc hoặc tạo bản nháp mới." />
        ) : (
          <View style={styles.list}>
            {paged.items.map((ver) => {
              const badge = INDOOR_STATUS_LABEL[ver.status];
              const isCurrent = ver.id === activeVersionId;
              return (
                <View
                  key={ver.id}
                  style={[
                    styles.versionCard,
                    {
                      borderColor: isCurrent ? theme.primary : theme.border,
                      backgroundColor: isCurrent ? theme.primarySoft : theme.surface,
                    },
                  ]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        v{ver.version_number} · {ver.title}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        Cập nhật: {fmtDateTime(ver.updated_at)}
                        {ver.published_at ? ` · Xuất bản: ${fmtDateTime(ver.published_at)}` : ''}
                      </ThemedText>
                      {ver.notes ? (
                        <ThemedText type="caption" themeColor="textTertiary" numberOfLines={2}>
                          {ver.notes}
                        </ThemedText>
                      ) : null}
                    </View>
                    <StatusBadge label={badge.label} bg={badge.bg} color={badge.color} />
                  </View>

                  <View style={styles.actionsRow}>
                    <Button
                      title={ver.status === 'archived' ? 'Xem sơ đồ' : 'Mở trong trình sửa'}
                      icon="map-outline"
                      size="sm"
                      variant={isCurrent ? 'primary' : 'secondary'}
                      onPress={() => onOpenEditor(ver)}
                    />
                    <ActionMenu
                      compact
                      title={`v${ver.version_number} · ${ver.title}`}
                      items={[
                        {
                          id: 'clone',
                          label: 'Nhân bản thành bản nháp mới',
                          icon: 'copy-outline',
                          disabled: busyKey === `ver-clone:${ver.id}`,
                          onPress: () => onCloneVersion(ver),
                        },
                        ...(ver.status !== 'published' && hasPublished
                          ? [
                              {
                                id: 'diff',
                                label: 'So sánh với bản chính thức',
                                icon: 'git-compare-outline' as const,
                                disabled: busyKey === `ver-diff:${ver.id}`,
                                onPress: () => onCompareWithPublished(ver.id),
                              },
                            ]
                          : []),
                        ...(ver.status === 'published'
                          ? [
                              {
                                id: 'unpublish',
                                label: 'Thu hồi bản chính thức',
                                icon: 'arrow-undo-outline' as const,
                                tone: 'danger' as const,
                                disabled: busyKey === `ver-unpub:${ver.id}`,
                                onPress: () => onRequestUnpublish(ver),
                              },
                            ]
                          : []),
                        ...(ver.status === 'archived'
                          ? [
                              {
                                id: 'rollback',
                                label: 'Khôi phục & xuất bản lại',
                                icon: 'refresh-circle-outline' as const,
                                tone: 'primary' as const,
                                disabled: busyKey === `ver-rollback:${ver.id}`,
                                onPress: () => onRequestRollback(ver),
                              },
                            ]
                          : []),
                        ...(ver.status !== 'published'
                          ? [
                              {
                                id: 'delete',
                                label: 'Xóa phiên bản',
                                icon: 'trash-outline' as const,
                                tone: 'danger' as const,
                                disabled: busyKey === `ver-del:${ver.id}`,
                                onPress: () => onRequestDelete(ver),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {paged.totalPages > 1 ? (
          <View style={styles.rowBetween}>
            <Button
              title="Trang trước"
              icon="chevron-back"
              size="sm"
              variant="secondary"
              disabled={paged.page <= 1}
              onPress={() => setPage((p) => Math.max(1, p - 1))}
            />
            <ThemedText type="smallBold">
              Trang {paged.page} / {paged.totalPages}
            </ThemedText>
            <Button
              title="Trang sau"
              icon="chevron-forward"
              size="sm"
              variant="secondary"
              disabled={paged.page >= paged.totalPages}
              onPress={() => setPage((p) => Math.min(paged.totalPages, p + 1))}
            />
          </View>
        ) : null}
      </Card>

      {/* Audit History */}
      <Card style={styles.card}>
        <ThemedText type="heading">Lịch sử chỉnh sửa ({history.length})</ThemedText>
        {pagedHistory.items.length === 0 ? (
          <EmptyState icon="document-text-outline" title="Chưa có lịch sử chỉnh sửa" description="Các thao tác tạo, lưu, xuất bản và thu hồi sẽ được ghi nhận tại đây." />
        ) : (
          <View style={styles.list}>
            {pagedHistory.items.map((h) => (
              <View key={h.id} style={[styles.historyRow, { borderBottomColor: theme.borderSubtle }]}>
                <ThemedText type="small">{h.summary}</ThemedText>
                <ThemedText type="caption" themeColor="textTertiary">
                  {h.actor_name} · {fmtDateTime(h.created_at)}
                </ThemedText>
              </View>
            ))}
          </View>
        )}
        {pagedHistory.totalPages > 1 ? (
          <View style={styles.rowBetween}>
            <Button
              title="Trang trước"
              size="sm"
              variant="secondary"
              disabled={pagedHistory.page <= 1}
              onPress={() => setHistoryPage((p) => Math.max(1, p - 1))}
            />
            <ThemedText type="caption" themeColor="textSecondary">
              Trang {pagedHistory.page} / {pagedHistory.totalPages}
            </ThemedText>
            <Button
              title="Trang sau"
              size="sm"
              variant="secondary"
              disabled={pagedHistory.page >= pagedHistory.totalPages}
              onPress={() => setHistoryPage((p) => Math.min(pagedHistory.totalPages, p + 1))}
            />
          </View>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.md },
  card: { gap: Spacing.md },
  flex: { flex: 1, minWidth: 0 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  filterWide: { flexGrow: 2, flexBasis: 240, minWidth: 200 },
  filterCompact: { flexGrow: 1, flexBasis: 190, minWidth: 170 },
  list: { gap: Spacing.sm },
  versionCard: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  historyRow: {
    paddingVertical: Spacing.xs + 2,
    borderBottomWidth: 1,
    gap: 2,
  },
});
