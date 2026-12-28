import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { resolveBuildingStatus, resolveFloorStatus } from '@/core/data/indoor-repository';
import { paginateList } from '@/core/domain/indoor-admin-filters';
import type { IndoorBuilding, IndoorFloor, IndoorMapObject, IndoorMapVersion } from '@/core/domain/indoor-types';
import type { EntityLifecycleStatus } from '@/core/domain/types';
import { searchText } from '@/core/utils/format';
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
 * Section 4 – Redesigned Floor Management Tab.
 * Strictly scoped to the selected Building so Admins cannot accidentally edit floors of another building.
 */
export function AdminIndoorFloorsTab({
  buildings,
  selectedBuildingId,
  onSelectBuilding,
  floors,
  objects,
  activeVersion,
  busyKey,
  savingFloor,
  uploadingBlueprint,
  onAddFloor,
  onEditFloor,
  onCloneFloor,
  onSetFloorStatus,
  onDeleteFloor,
  onOpenFloorRooms,
  onOpenFloorMap,
  onUploadBlueprint,
}: {
  buildings: readonly IndoorBuilding[];
  selectedBuildingId: string;
  onSelectBuilding: (buildingId: string) => void;
  floors: readonly IndoorFloor[];
  objects: readonly IndoorMapObject[];
  activeVersion: IndoorMapVersion | null;
  busyKey: string | null;
  savingFloor: boolean;
  uploadingBlueprint: boolean;
  onAddFloor: (input: {
    buildingId: string;
    code: string;
    floorNumber: number;
    name: string;
    description: string;
    widthMeters: number;
    heightMeters: number;
  }) => Promise<boolean>;
  onEditFloor: (floor: IndoorFloor) => void;
  onCloneFloor: (floor: IndoorFloor) => void;
  onSetFloorStatus: (floor: IndoorFloor, status: EntityLifecycleStatus) => void;
  onDeleteFloor: (floor: IndoorFloor) => void;
  onOpenFloorRooms: (floor: IndoorFloor) => void;
  onOpenFloorMap: (floor: IndoorFloor) => void;
  onUploadBlueprint: (floor: IndoorFloor) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EntityLifecycleStatus>('all');
  const [page, setPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('F1');
  const [newNum, setNewNum] = useState('1');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newW, setNewW] = useState('40');
  const [newH, setNewH] = useState('24');

  const selectedBuilding = useMemo(
    () => buildings.find((b) => b.id === selectedBuildingId) ?? null,
    [buildings, selectedBuildingId],
  );
  const buildingActive = selectedBuilding ? resolveBuildingStatus(selectedBuilding) === 'active' : false;

  // Strictly only floors belonging to the selected building
  const buildingFloors = useMemo(() => {
    if (!selectedBuildingId) return [];
    const q = searchText(query);
    return floors
      .filter((f) => f.building_id === selectedBuildingId)
      .filter((f) => {
        const st = resolveFloorStatus(f);
        if (st === 'deleted') return false;
        if (statusFilter !== 'all' && st !== statusFilter) return false;
        if (q && !searchText(`${f.code ?? ''} ${f.name} ${f.description ?? ''} ${f.floor_number}`).includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.floor_number - b.floor_number || a.sort_order - b.sort_order);
  }, [floors, selectedBuildingId, query, statusFilter]);

  const paged = useMemo(() => paginateList(buildingFloors, page, 10), [buildingFloors, page]);

  const handleOpenAdd = () => {
    const nextNum =
      buildingFloors.length > 0 ? Math.max(...buildingFloors.map((f) => f.floor_number)) + 1 : 1;
    setNewNum(String(nextNum));
    setNewCode(`F${nextNum}`);
    setNewName(`Tầng ${nextNum}`);
    setNewDesc('');
    setNewW('40');
    setNewH('24');
    setAddOpen(true);
  };

  const handleSubmitAdd = async () => {
    if (!selectedBuildingId) return;
    const ok = await onAddFloor({
      buildingId: selectedBuildingId,
      code: newCode,
      floorNumber: Number(newNum) || 1,
      name: newName,
      description: newDesc,
      widthMeters: Math.max(10, Number(newW) || 40),
      heightMeters: Math.max(10, Number(newH) || 24),
    });
    if (ok) setAddOpen(false);
  };

  return (
    <View style={styles.section}>
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">
              Quản lý Tầng {selectedBuilding ? `— ${selectedBuilding.code} · ${selectedBuilding.name}` : ''}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Chỉ hiển thị và cho phép thao tác các tầng thuộc đúng tòa nhà đang chọn ({buildingFloors.length} tầng).
            </ThemedText>
          </View>
          <Button
            title="Thêm tầng mới"
            icon="add-circle-outline"
            size="sm"
            disabled={!selectedBuilding || !buildingActive}
            onPress={handleOpenAdd}
          />
        </View>

        {buildings.length === 0 ? (
          <Notice tone="warning">
            Chi nhánh hiện chưa có tòa nhà nào. Hãy chuyển sang mục Tòa nhà để tạo tòa nhà trước khi thêm tầng.
          </Notice>
        ) : (
          <View style={styles.filterRow}>
            <View style={styles.filterItem}>
              <SelectField
                label="Tòa nhà đang quản lý *"
                value={selectedBuildingId}
                options={buildings.map((b) => ({
                  value: b.id,
                  label: `${b.code} · ${b.name}`,
                  description: resolveBuildingStatus(b) === 'active' ? 'Đang hoạt động' : 'Tạm ngừng',
                }))}
                onChange={(id) => {
                  onSelectBuilding(id);
                  setPage(1);
                }}
              />
            </View>
            <View style={styles.filterItem}>
              <TextField
                label="Tìm tầng"
                icon="search-outline"
                value={query}
                onChangeText={(v) => {
                  setQuery(v);
                  setPage(1);
                }}
                placeholder="Mã tầng, tên tầng…"
              />
            </View>
            <View style={styles.filterItem}>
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
        )}

        {selectedBuilding && !buildingActive ? (
          <Notice tone="warning">
            Tòa nhà &ldquo;{selectedBuilding.name}&rdquo; đang tạm ngừng. Kích hoạt lại tòa nhà trước khi thêm tầng mới.
          </Notice>
        ) : null}

        {selectedBuilding ? (
          paged.items.length === 0 ? (
            <EmptyState
              icon="layers-outline"
              title="Chưa có tầng nào trong tòa nhà này"
              description="Nhấn Thêm tầng mới để tạo tầng đầu tiên cho tòa nhà đang chọn."
            />
          ) : (
            <View style={styles.floorStack}>
              {paged.items.map((fl) => {
                const st = resolveFloorStatus(fl);
                const badge = ENTITY_STATUS_LABEL[st];
                const roomCount = objects.filter(
                  (o) =>
                    o.floor_id === fl.id &&
                    o.metadata?.catalog_deleted !== true &&
                    (o.object_type === 'room' ||
                      o.object_type === 'doctor_office' ||
                      o.object_type === 'reception' ||
                      o.object_type === 'lab' ||
                      o.object_type === 'ultrasound' ||
                      o.object_type === 'xray'),
                ).length;

                return (
                  <View
                    key={fl.id}
                    style={[styles.floorRow, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                    <View style={[styles.floorPill, { backgroundColor: theme.primarySoft }]}>
                      <ThemedText type="smallBold" themeColor="primary">
                        {fl.code || `T${fl.floor_number}`}
                      </ThemedText>
                    </View>
                    <View style={styles.flex}>
                      <View style={styles.rowBetween}>
                        <ThemedText type="smallBold">{fl.name}</ThemedText>
                        <StatusBadge label={badge.label} bg={badge.bg} color={badge.color} />
                      </View>
                      <ThemedText type="caption" themeColor="textSecondary">
                        Số phòng: {roomCount} · Kích thước: {fl.width_meters}m × {fl.height_meters}m · Bản đồ:{' '}
                        {activeVersion ? `v${activeVersion.version_number}` : 'Chưa có'}
                        {fl.reference_image_uri ? ' · Có ảnh sơ đồ nền' : ''}
                      </ThemedText>
                    </View>
                    <View style={styles.actionsRow}>
                      <Button
                        title={`Phòng (${roomCount})`}
                        icon="medkit-outline"
                        size="sm"
                        variant="secondary"
                        onPress={() => onOpenFloorRooms(fl)}
                      />
                      <Button
                        title="Mở 2D/3D"
                        icon="map-outline"
                        size="sm"
                        variant="secondary"
                        onPress={() => onOpenFloorMap(fl)}
                      />
                      <ActionMenu
                        compact
                        title={`${fl.code || fl.floor_number} · ${fl.name}`}
                        items={[
                          {
                            id: 'edit',
                            label: 'Sửa thông tin tầng',
                            icon: 'create-outline',
                            onPress: () => onEditFloor(fl),
                          },
                          {
                            id: 'clone',
                            label: 'Nhân bản tầng',
                            icon: 'copy-outline',
                            onPress: () => onCloneFloor(fl),
                          },
                          {
                            id: 'blueprint',
                            label: uploadingBlueprint ? 'Đang tải ảnh sơ đồ…' : 'Tải ảnh sơ đồ nền (Storage)',
                            icon: 'cloud-upload-outline',
                            disabled: uploadingBlueprint,
                            onPress: () => onUploadBlueprint(fl),
                          },
                          {
                            id: 'toggle',
                            label:
                              st === 'active'
                                ? 'Tạm ngừng tầng'
                                : st === 'archived'
                                  ? 'Khôi phục tầng'
                                  : 'Kích hoạt lại tầng',
                            icon: st === 'active' ? 'pause-circle-outline' : 'play-circle-outline',
                            disabled: busyKey === `floor:${fl.id}:${st === 'active' ? 'inactive' : 'active'}`,
                            onPress: () => onSetFloorStatus(fl, st === 'active' ? 'inactive' : 'active'),
                          },
                          ...(st !== 'archived'
                            ? [
                                {
                                  id: 'archive',
                                  label: 'Lưu trữ tầng',
                                  icon: 'archive-outline' as const,
                                  disabled: busyKey === `floor:${fl.id}:archived`,
                                  onPress: () => onSetFloorStatus(fl, 'archived'),
                                },
                              ]
                            : []),
                          {
                            id: 'delete',
                            label: 'Xóa tầng',
                            icon: 'trash-outline',
                            tone: 'danger',
                            onPress: () => onDeleteFloor(fl),
                          },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )
        ) : null}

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

      {/* Add Floor Modal */}
      <ConfirmDialog
        open={addOpen}
        title="Thêm tầng mới"
        confirmLabel="Lưu tầng"
        loading={savingFloor}
        onClose={() => setAddOpen(false)}
        onConfirm={() => void handleSubmitAdd()}>
        <Notice tone="info">
          Tòa nhà gắn kết: {selectedBuilding ? `${selectedBuilding.code} · ${selectedBuilding.name}` : 'Chưa chọn'}
        </Notice>
        <View style={styles.filterRow}>
          <View style={styles.filterItem}>
            <TextField label="Mã tầng * (VD: F1, B1)" value={newCode} onChangeText={setNewCode} autoCapitalize="characters" />
          </View>
          <View style={styles.filterItem}>
            <TextField label="Số tầng" value={newNum} onChangeText={setNewNum} keyboardType="numbers-and-punctuation" />
          </View>
        </View>
        <TextField label="Tên tầng *" value={newName} onChangeText={setNewName} placeholder="VD: Tầng 2 — Khoa Nội" />
        <TextField label="Mô tả tầng" value={newDesc} onChangeText={setNewDesc} placeholder="VD: Phòng khám & Xét nghiệm" />
        <View style={styles.filterRow}>
          <View style={styles.filterItem}>
            <TextField label="Chiều dài (m)" value={newW} onChangeText={setNewW} keyboardType="number-pad" />
          </View>
          <View style={styles.filterItem}>
            <TextField label="Chiều rộng (m)" value={newH} onChangeText={setNewH} keyboardType="number-pad" />
          </View>
        </View>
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
  filterItem: { flexGrow: 1, flexBasis: 190, minWidth: 170 },
  floorStack: { gap: Spacing.sm },
  floorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.md,
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  floorPill: {
    minWidth: 52,
    height: 44,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
    alignItems: 'center',
  },
});
