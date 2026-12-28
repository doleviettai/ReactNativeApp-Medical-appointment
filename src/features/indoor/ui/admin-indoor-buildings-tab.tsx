import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { resolveBuildingStatus } from '@/core/data/indoor-repository';
import { paginateList } from '@/core/domain/indoor-admin-filters';
import type { IndoorBuilding, IndoorFloor, IndoorMapObject, IndoorMapVersion } from '@/core/domain/indoor-types';
import type { EntityLifecycleStatus } from '@/core/domain/types';
import { fmtDateTime, searchText } from '@/core/utils/format';
import { ENTITY_STATUS_LABEL } from '@/features/indoor/ui/indoor-labels';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ActionMenu } from '@/shared/ui/action-menu';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { SelectField } from '@/shared/ui/select-field';
import { StatusBadge } from '@/shared/ui/status-badge';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Section 3 – Redesigned Building Management Tab.
 * Cards with building code, name, branch, floor count, room count, status badge, map version, updated date,
 * search, status filter, pagination, and a three-dot menu for secondary actions.
 */
export function AdminIndoorBuildingsTab({
  branchName,
  buildings,
  floors,
  objects,
  activeVersion,
  busyKey,
  savingBuilding,
  onAddBuilding,
  onEditBuilding,
  onManageFloors,
  onToggleStatus,
  onDeleteBuilding,
}: {
  branchName: string;
  buildings: readonly IndoorBuilding[];
  floors: readonly IndoorFloor[];
  objects: readonly IndoorMapObject[];
  activeVersion: IndoorMapVersion | null;
  busyKey: string | null;
  savingBuilding: boolean;
  onAddBuilding: (input: { code: string; name: string; zone: string }) => Promise<boolean>;
  onEditBuilding: (building: IndoorBuilding) => void;
  onManageFloors: (building: IndoorBuilding) => void;
  onToggleStatus: (building: IndoorBuilding, next: EntityLifecycleStatus) => void;
  onDeleteBuilding: (building: IndoorBuilding) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EntityLifecycleStatus>('all');
  const [page, setPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newZone, setNewZone] = useState('');
  const [detailTarget, setDetailTarget] = useState<IndoorBuilding | null>(null);

  const filtered = useMemo(() => {
    const q = searchText(query);
    return buildings.filter((b) => {
      const st = resolveBuildingStatus(b);
      if (st === 'deleted') return false;
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (q && !searchText(`${b.code} ${b.name} ${b.zone_name}`).includes(q)) return false;
      return true;
    });
  }, [buildings, query, statusFilter]);

  const paged = useMemo(() => paginateList(filtered, page, 8), [filtered, page]);

  const handleSubmitAdd = async () => {
    const ok = await onAddBuilding({ code: newCode, name: newName, zone: newZone });
    if (ok) {
      setNewCode('');
      setNewName('');
      setNewZone('');
      setAddOpen(false);
    }
  };

  return (
    <View style={styles.section}>
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Quản lý Tòa nhà ({filtered.length}/{buildings.length})</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Chi nhánh: {branchName || 'Chưa chọn'} · Phiên bản bản đồ: {activeVersion ? `v${activeVersion.version_number}` : 'Chưa có'}
            </ThemedText>
          </View>
          <Button
            title="Thêm tòa nhà"
            icon="add-circle-outline"
            size="sm"
            onPress={() => setAddOpen(true)}
          />
        </View>

        <View style={styles.filterRow}>
          <View style={styles.filterWide}>
            <TextField
              label="Tìm kiếm tòa nhà"
              icon="search-outline"
              value={query}
              onChangeText={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Tên tòa, mã tòa, khu vực…"
            />
          </View>
          <View style={styles.filterCompact}>
            <SelectField
              label="Trạng thái"
              value={statusFilter}
              onChange={(v) => {
                setStatusFilter(v as 'all' | EntityLifecycleStatus);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'Tất cả trạng thái' },
                { value: 'active', label: 'Đang hoạt động' },
                { value: 'inactive', label: 'Tạm ngưng' },
                { value: 'archived', label: 'Đã lưu trữ' },
              ]}
            />
          </View>
        </View>

        {paged.items.length === 0 ? (
          <EmptyState
            icon="business-outline"
            title="Chưa có tòa nhà phù hợp"
            description="Nhấn Thêm tòa nhà hoặc đặt lại bộ lọc tìm kiếm."
          />
        ) : (
          <View style={styles.grid}>
            {paged.items.map((b) => {
              const st = resolveBuildingStatus(b);
              const badge = ENTITY_STATUS_LABEL[st];
              const bFloors = floors.filter((f) => f.building_id === b.id);
              const bRooms = objects.filter(
                (o) =>
                  o.building_id === b.id &&
                  o.metadata?.catalog_deleted !== true &&
                  (o.object_type === 'room' || o.object_type === 'doctor_office' || o.object_type === 'reception'),
              );
              return (
                <View key={b.id} style={[styles.itemCard, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        {b.name} ({b.code})
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {branchName} {b.zone_name ? `· ${b.zone_name}` : ''}
                      </ThemedText>
                    </View>
                    <StatusBadge label={badge.label} bg={badge.bg} color={badge.color} />
                  </View>

                  <View style={[styles.metaStrip, { backgroundColor: theme.backgroundElement }]}>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Số tầng: <ThemedText type="caption" style={styles.bold}>{bFloors.length}</ThemedText>
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Số phòng: <ThemedText type="caption" style={styles.bold}>{bRooms.length}</ThemedText>
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Bản đồ: <ThemedText type="caption" style={styles.bold}>{activeVersion ? `v${activeVersion.version_number}` : '—'}</ThemedText>
                    </ThemedText>
                  </View>

                  <ThemedText type="caption" themeColor="textTertiary">
                    Cập nhật: {fmtDateTime(b.updated_at)}
                  </ThemedText>

                  <View style={styles.actionsRow}>
                    <Button
                      title={`Quản lý tầng (${bFloors.length})`}
                      icon="layers-outline"
                      size="sm"
                      variant="secondary"
                      onPress={() => onManageFloors(b)}
                    />
                    <ActionMenu
                      compact
                      title={`${b.code} · ${b.name}`}
                      items={[
                        {
                          id: 'detail',
                          label: 'Xem chi tiết',
                          icon: 'eye-outline',
                          onPress: () => setDetailTarget(b),
                        },
                        {
                          id: 'edit',
                          label: 'Sửa thông tin tòa nhà',
                          icon: 'create-outline',
                          onPress: () => onEditBuilding(b),
                        },
                        {
                          id: 'floors',
                          label: 'Quản lý tầng',
                          icon: 'layers-outline',
                          onPress: () => onManageFloors(b),
                        },
                        {
                          id: 'toggle',
                          label: st === 'active' ? 'Tạm ngừng tòa nhà' : 'Kích hoạt lại tòa nhà',
                          icon: st === 'active' ? 'pause-circle-outline' : 'play-circle-outline',
                          disabled: busyKey === `bld:${b.id}`,
                          onPress: () => onToggleStatus(b, st === 'active' ? 'inactive' : 'active'),
                        },
                        {
                          id: 'delete',
                          label: 'Xóa tòa nhà',
                          icon: 'trash-outline',
                          tone: 'danger',
                          disabled: busyKey === `bld-dep:${b.id}`,
                          onPress: () => onDeleteBuilding(b),
                        },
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

      {/* Add Building Modal */}
      <ConfirmDialog
        open={addOpen}
        title="Thêm Tòa nhà / Khu vực mới"
        confirmLabel="Lưu tòa nhà"
        loading={savingBuilding}
        onClose={() => setAddOpen(false)}
        onConfirm={() => void handleSubmitAdd()}>
        <Notice tone="info">Chi nhánh áp dụng: {branchName}</Notice>
        <TextField label="Mã tòa nhà *" value={newCode} onChangeText={setNewCode} placeholder="VD: A, B, C" />
        <TextField label="Tên tòa nhà *" value={newName} onChangeText={setNewName} placeholder="VD: Tòa nhà A — Khoa Nội" />
        <TextField label="Khu vực" value={newZone} onChangeText={setNewZone} placeholder="VD: Khu Khám Bệnh" />
      </ConfirmDialog>

      {/* Building Detail Modal */}
      <ConfirmDialog
        open={detailTarget !== null}
        title={detailTarget ? `${detailTarget.code} · ${detailTarget.name}` : ''}
        confirmLabel="Quản lý tầng"
        cancelLabel="Đóng"
        onClose={() => setDetailTarget(null)}
        onConfirm={() => {
          if (detailTarget) {
            const target = detailTarget;
            setDetailTarget(null);
            onManageFloors(target);
          }
        }}>
        {detailTarget ? (
          <View style={styles.detailBox}>
            <ThemedText type="small">Chi nhánh: {branchName}</ThemedText>
            <ThemedText type="small">Khu vực: {detailTarget.zone_name || 'Chưa phân khu'}</ThemedText>
            <ThemedText type="small">
              Số tầng hiện có: {floors.filter((f) => f.building_id === detailTarget.id).length}
            </ThemedText>
            <ThemedText type="small">
              Trạng thái: {ENTITY_STATUS_LABEL[resolveBuildingStatus(detailTarget)].label}
            </ThemedText>
            <ThemedText type="small">Cập nhật: {fmtDateTime(detailTarget.updated_at)}</ThemedText>
            {detailTarget.description ? (
              <ThemedText type="caption" themeColor="textSecondary">
                Mô tả: {detailTarget.description}
              </ThemedText>
            ) : null}
          </View>
        ) : null}
      </ConfirmDialog>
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
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  itemCard: {
    flexGrow: 1,
    flexBasis: 310,
    minWidth: 270,
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  metaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.sm,
  },
  bold: { fontWeight: '700' },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  detailBox: { gap: Spacing.xs + 2 },
});
