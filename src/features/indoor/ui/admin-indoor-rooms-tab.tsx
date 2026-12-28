import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  filterAndSortRooms,
  floorsForScope,
  paginateList,
  type RoomSortField,
  type SortDirection,
} from '@/core/domain/indoor-admin-filters';
import { BRANCH_ROOM_TYPES, type BranchRoom } from '@/core/domain/indoor-room-catalog';
import { suggestRoomPlacement } from '@/core/domain/indoor-scope';
import type { IndoorBuilding, IndoorFloor, IndoorMapObject, IndoorObjectType } from '@/core/domain/indoor-types';
import type { LocationQrCode } from '@/core/domain/types';
import { useBranchRooms, useDeleteBranchRoom, useSaveBranchRoom } from '@/features/indoor/hooks/use-branch-rooms';
import { useAdminLocationQrs, usePublishedMapRoomDoctors } from '@/features/indoor/hooks/use-indoor';
import { INDOOR_OBJECT_META } from '@/features/indoor/ui/indoor-labels';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ActionMenu } from '@/shared/ui/action-menu';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { SelectField } from '@/shared/ui/select-field';
import { StatusBadge } from '@/shared/ui/status-badge';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/**
 * Section 5 – Redesigned Room Management Tab.
 * Searchable & sortable list/table of rooms showing Code, Name, Room Type, Branch, Building, Floor,
 * Assigned Doctors (from Supabase), Status, and Actions (Edit, Transfer Room with dependency check,
 * Open on 2D/3D map, View QR, Delete).
 */
export function AdminIndoorRoomsTab({
  adminId,
  branchId,
  branchName,
  buildings,
  floors,
  selectedBuildingId,
  selectedFloorId,
  bundleObjects,
  onBuildingChange,
  onFloorChange,
  onOpenOnMap,
  onOpenRoomQr,
  onMutated,
}: {
  adminId: string;
  branchId: string;
  branchName: string;
  buildings: readonly IndoorBuilding[];
  floors: readonly IndoorFloor[];
  selectedBuildingId: string;
  selectedFloorId: string;
  bundleObjects: readonly IndoorMapObject[];
  onBuildingChange: (id: string) => void;
  onFloorChange: (id: string) => void;
  onOpenOnMap: (room: BranchRoom) => void;
  onOpenRoomQr: (room: BranchRoom) => void;
  onMutated: () => void;
}) {
  const theme = useTheme();
  const toast = useToast();

  const { data: rooms, loading, error, reload } = useBranchRooms(adminId, branchId);
  const { data: roomDoctors } = usePublishedMapRoomDoctors(branchId);
  const { data: branchQrs } = useAdminLocationQrs(adminId, branchId);
  const saveRoomMut = useSaveBranchRoom();
  const deleteRoomMut = useDeleteBranchRoom();

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<IndoorObjectType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<RoomSortField>('code');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [page, setPage] = useState(1);

  // Add / Edit / Transfer modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<BranchRoom | null>(null);
  const [transferMode, setTransferMode] = useState(false);
  const [formBldId, setFormBldId] = useState('');
  const [formFlId, setFormFlId] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formDept, setFormDept] = useState('');
  const [formError, setFormError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<BranchRoom | null>(null);

  const bldById = useMemo(() => new Map(buildings.map((b) => [b.id, b])), [buildings]);
  const flById = useMemo(() => new Map(floors.map((f) => [f.id, f])), [floors]);

  const scopedFloors = useMemo(
    () => floorsForScope(floors, buildings, branchId, selectedBuildingId),
    [floors, buildings, branchId, selectedBuildingId],
  );

  const formFloors = useMemo(
    () => floorsForScope(floors, buildings, branchId, formBldId),
    [floors, buildings, branchId, formBldId],
  );

  const doctorsForRoom = useCallback(
    (room: BranchRoom): string[] => {
      const list = roomDoctors?.[room.id] ?? [];
      return [...new Set(list.map((d) => d.fullName).filter(Boolean))];
    },
    [roomDoctors],
  );

  const qrsForRoom = useCallback(
    (room: BranchRoom): LocationQrCode[] =>
      (branchQrs ?? []).filter(
        (q) =>
          !q.deleted_at &&
          q.status === 'active' &&
          (q.room_object_id === room.id ||
            (q.room_code &&
              q.room_code.trim().toLowerCase() === room.code.trim().toLowerCase() &&
              q.floor_id === room.floor_id)),
      ),
    [branchQrs],
  );

  const sortedRooms = useMemo(
    () =>
      filterAndSortRooms(
        rooms ?? [],
        {
          buildingId: selectedBuildingId,
          floorId: selectedFloorId,
          objectType: typeFilter,
          status: statusFilter,
          query,
          sortBy,
          sortDir,
        },
        floors,
      ),
    [rooms, selectedBuildingId, selectedFloorId, typeFilter, statusFilter, query, sortBy, sortDir, floors],
  );

  const paged = useMemo(() => paginateList(sortedRooms, page, 10), [sortedRooms, page]);

  const openAddModal = () => {
    const bId = selectedBuildingId || buildings[0]?.id || '';
    const fList = floorsForScope(floors, buildings, branchId, bId);
    const fId = selectedFloorId && fList.some((f) => f.id === selectedFloorId) ? selectedFloorId : fList[0]?.id || '';
    setEditingRoom(null);
    setTransferMode(false);
    setFormBldId(bId);
    setFormFlId(fId);
    setFormCode('');
    setFormName('');
    setFormDept('');
    setFormError('');
    setFormOpen(true);
  };

  const openEditModal = (room: BranchRoom, transfer = false) => {
    setEditingRoom(room);
    setTransferMode(transfer);
    setFormBldId(room.building_id);
    setFormFlId(room.floor_id);
    setFormCode(room.code);
    setFormName(room.name);
    setFormDept(room.department);
    setFormError('');
    setFormOpen(true);
  };

  const transferImpact = useMemo(() => {
    if (!editingRoom || !transferMode) return null;
    const movedLocation = editingRoom.building_id !== formBldId || editingRoom.floor_id !== formFlId;
    const docs = doctorsForRoom(editingRoom);
    const activeQrs = qrsForRoom(editingRoom);
    return { movedLocation, doctors: docs, activeQrCount: activeQrs.length };
  }, [editingRoom, transferMode, formBldId, formFlId, doctorsForRoom, qrsForRoom]);

  const handleSaveRoom = async () => {
    if (saveRoomMut.busy) return;
    if (!formBldId || !formFlId) {
      setFormError('Vui lòng chọn đầy đủ Tòa nhà và Tầng.');
      return;
    }
    if (!formCode.trim() || !formName.trim()) {
      setFormError('Vui lòng nhập đầy đủ Mã phòng và Tên phòng.');
      return;
    }
    setFormError('');

    const targetFloor = floors.find((f) => f.id === formFlId) ?? null;
    const placement =
      !editingRoom || (transferMode && (editingRoom.floor_id !== formFlId || editingRoom.building_id !== formBldId))
        ? targetFloor
          ? suggestRoomPlacement(targetFloor, bundleObjects, Math.min(4, targetFloor.width_meters), Math.min(4, targetFloor.height_meters))
          : null
        : null;

    const res = await saveRoomMut.run(adminId, {
      id: editingRoom?.id,
      branch_id: branchId,
      building_id: formBldId,
      floor_id: formFlId,
      code: formCode.trim(),
      name: formName.trim(),
      department: formDept.trim(),
      x: placement?.x ?? editingRoom?.x ?? 2,
      y: placement?.y ?? editingRoom?.y ?? 2,
      width: placement?.width ?? editingRoom?.width ?? 4,
      height: placement?.height ?? editingRoom?.height ?? 4,
    });

    if (!res.ok) {
      setFormError(ERROR_MESSAGE[res.code].description ?? ERROR_MESSAGE[res.code].title);
      return;
    }

    setFormOpen(false);
    reload();
    onMutated();
    toast({
      tone: 'success',
      title: transferMode ? 'Đã chuyển vị trí phòng' : editingRoom ? 'Đã cập nhật thông tin phòng' : 'Đã thêm phòng mới',
      description: `${formCode.trim()} · ${formName.trim()} đã đồng bộ lên Supabase.`,
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteRoomMut.busy) return;
    const res = await deleteRoomMut.run(adminId, deleteTarget.id);
    if (!res.ok) {
      toast({
        tone: 'error',
        title: res.code === 'IN_USE' ? 'Phòng đang có bác sĩ phụ trách' : ERROR_MESSAGE[res.code].title,
        description:
          res.code === 'IN_USE'
            ? 'Hãy chuyển bác sĩ sang phòng khác trước khi xóa phòng này.'
            : ERROR_MESSAGE[res.code].description,
      });
      return;
    }
    setDeleteTarget(null);
    reload();
    onMutated();
    toast({ tone: 'success', title: 'Đã xóa phòng khỏi danh mục' });
  };

  return (
    <View style={styles.section}>
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <ThemedText type="heading">Quản lý Phòng ({sortedRooms.length}/{rooms?.length ?? 0})</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Chi nhánh: {branchName} · Đồng bộ trực tiếp với bản đồ 2D/3D, phân công bác sĩ và mã QR.
            </ThemedText>
          </View>
          <Button
            title="Thêm phòng mới"
            icon="add-circle-outline"
            size="sm"
            disabled={buildings.length === 0 || floors.length === 0}
            onPress={openAddModal}
          />
        </View>

        {/* Linked Filters & Sort */}
        <View style={styles.filterGrid}>
          <View style={styles.filterItem}>
            <SelectField
              label="Tòa nhà"
              value={selectedBuildingId}
              options={[
                { value: '', label: 'Tất cả tòa nhà' },
                ...buildings.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })),
              ]}
              onChange={(id) => {
                onBuildingChange(id);
                onFloorChange('');
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Tầng"
              value={selectedFloorId}
              options={[
                { value: '', label: 'Tất cả tầng' },
                ...scopedFloors.map((f) => ({ value: f.id, label: f.name })),
              ]}
              onChange={(id) => {
                onFloorChange(id);
                setPage(1);
              }}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Loại phòng"
              value={typeFilter}
              onChange={(v) => {
                setTypeFilter(v as IndoorObjectType | 'all');
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'Tất cả loại phòng' },
                ...BRANCH_ROOM_TYPES.map((t) => ({ value: t, label: INDOOR_OBJECT_META[t].label })),
              ]}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Trạng thái"
              value={statusFilter}
              onChange={(v) => {
                setStatusFilter(v as 'all' | 'active' | 'inactive');
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'Tất cả trạng thái' },
                { value: 'active', label: 'Đang hoạt động' },
                { value: 'inactive', label: 'Tạm ngừng' },
              ]}
            />
          </View>
          <View style={styles.filterItem}>
            <SelectField
              label="Sắp xếp theo"
              value={`${sortBy}:${sortDir}`}
              onChange={(v) => {
                const [f, d] = v.split(':') as [RoomSortField, SortDirection];
                setSortBy(f);
                setSortDir(d);
              }}
              options={[
                { value: 'code:asc', label: 'Mã phòng (A → Z)' },
                { value: 'code:desc', label: 'Mã phòng (Z → A)' },
                { value: 'name:asc', label: 'Tên phòng (A → Z)' },
                { value: 'floor:asc', label: 'Tầng (Thấp → Cao)' },
                { value: 'type:asc', label: 'Loại phòng' },
              ]}
            />
          </View>
        </View>

        <View style={styles.rowBetween}>
          <View style={styles.searchFlex}>
            <TextField
              label="Tìm kiếm phòng"
              icon="search-outline"
              value={query}
              onChangeText={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Mã phòng, tên phòng, khoa / bộ phận…"
            />
          </View>
          <Button
            title="Đặt lại"
            size="sm"
            variant="ghost"
            onPress={() => {
              onBuildingChange('');
              onFloorChange('');
              setTypeFilter('all');
              setStatusFilter('all');
              setQuery('');
              setPage(1);
            }}
          />
        </View>

        {error ? (
          <ErrorState onRetry={reload} description="Không tải được danh sách phòng từ Supabase." />
        ) : loading && !rooms ? (
          <SkeletonList count={3} />
        ) : paged.items.length === 0 ? (
          <EmptyState
            icon="medkit-outline"
            title="Không có phòng phù hợp"
            description="Đổi bộ lọc hoặc nhấn Thêm phòng mới để tạo phòng trong tầng đang chọn."
          />
        ) : (
          <View style={styles.roomList}>
            {paged.items.map((room) => {
              const bld = bldById.get(room.building_id);
              const fl = flById.get(room.floor_id);
              const docs = doctorsForRoom(room);
              const activeQrs = qrsForRoom(room);
              const meta = INDOOR_OBJECT_META[room.object_type];

              return (
                <View
                  key={room.id}
                  style={[styles.roomCard, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex}>
                      <ThemedText type="smallBold">
                        {room.code} · {room.name}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {meta?.label ?? room.object_type}
                        {room.department ? ` · ${room.department}` : ''}
                      </ThemedText>
                    </View>
                    <StatusBadge
                      label={room.is_active ? 'Đang hoạt động' : 'Tạm ngừng'}
                      tone={room.is_active ? 'success' : 'warning'}
                    />
                  </View>

                  <View style={[styles.metaStrip, { backgroundColor: theme.backgroundElement }]}>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Chi nhánh: {branchName}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Tòa nhà: {bld ? `${bld.code} · ${bld.name}` : '—'}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Tầng: {fl?.name ?? '—'}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      Bác sĩ phụ trách: {docs.length > 0 ? docs.join(', ') : 'Chưa gán'}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary">
                      QR đang hoạt động: {activeQrs.length} · Định tuyến: {room.entry_node_id ? 'Đã nối cửa' : 'Chưa nối cửa'}
                    </ThemedText>
                  </View>

                  <View style={styles.actionsRow}>
                    <Button
                      title="Vị trí trên bản đồ"
                      icon="map-outline"
                      size="sm"
                      variant="secondary"
                      onPress={() => onOpenOnMap(room)}
                    />
                    <Button
                      title={`QR (${activeQrs.length})`}
                      icon="qr-code-outline"
                      size="sm"
                      variant="secondary"
                      onPress={() => onOpenRoomQr(room)}
                    />
                    <ActionMenu
                      compact
                      title={`${room.code} · ${room.name}`}
                      items={[
                        {
                          id: 'edit',
                          label: 'Sửa thông tin phòng',
                          icon: 'create-outline',
                          onPress: () => openEditModal(room, false),
                        },
                        {
                          id: 'transfer',
                          label: 'Chuyển phòng (tòa / tầng khác)',
                          icon: 'swap-horizontal-outline',
                          onPress: () => openEditModal(room, true),
                        },
                        {
                          id: 'map',
                          label: 'Chỉnh vị trí trên bản đồ 2D/3D',
                          icon: 'map-outline',
                          onPress: () => onOpenOnMap(room),
                        },
                        {
                          id: 'delete',
                          label: 'Xóa phòng',
                          icon: 'trash-outline',
                          tone: 'danger',
                          onPress: () => setDeleteTarget(room),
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

      {/* Add / Edit / Transfer Room Modal */}
      <ConfirmDialog
        open={formOpen}
        title={
          transferMode
            ? `Chuyển phòng: ${editingRoom?.code ?? ''}`
            : editingRoom
              ? `Sửa phòng: ${editingRoom.code}`
              : 'Thêm phòng mới'
        }
        confirmLabel={transferMode ? 'Xác nhận chuyển phòng' : 'Lưu phòng'}
        loading={saveRoomMut.busy}
        onClose={() => setFormOpen(false)}
        onConfirm={() => void handleSaveRoom()}>
        <SelectField
          label="Tòa nhà *"
          value={formBldId}
          disabled={!!editingRoom && !transferMode}
          options={buildings.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))}
          onChange={(id) => {
            setFormBldId(id);
            const fls = floorsForScope(floors, buildings, branchId, id);
            setFormFlId(fls[0]?.id ?? '');
          }}
        />
        <SelectField
          label="Tầng *"
          value={formFlId}
          disabled={!!editingRoom && !transferMode}
          options={formFloors.map((f) => ({ value: f.id, label: f.name }))}
          onChange={setFormFlId}
        />

        {transferImpact ? (
          <Notice tone={transferImpact.doctors.length > 0 || transferImpact.activeQrCount > 0 ? 'warning' : 'info'}>
            Kiểm tra quan hệ dữ liệu trước khi chuyển phòng:{' '}
            {transferImpact.doctors.length > 0
              ? `${transferImpact.doctors.length} bác sĩ phụ trách (${transferImpact.doctors.join(', ')})`
              : '0 bác sĩ phụ trách'}
            {' · '}
            {transferImpact.activeQrCount} mã QR đang hoạt động. Sau khi chuyển tầng/tòa, hãy kiểm tra lại phân công lịch hẹn và mã QR dán tại cửa phòng.
          </Notice>
        ) : null}

        <TextField label="Mã phòng *" value={formCode} onChangeText={setFormCode} placeholder="VD: P.201, A201" />
        <TextField label="Tên phòng *" value={formName} onChangeText={setFormName} placeholder="VD: Phòng khám Nội tổng quát 201" />
        <TextField label="Khoa / Bộ phận" value={formDept} onChangeText={setFormDept} placeholder="VD: Khoa Nội, Cận lâm sàng" />
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
      </ConfirmDialog>

      {/* Delete Room Confirm */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Xác nhận xóa phòng?"
        message={`Xóa phòng "${deleteTarget?.code ?? ''} · ${deleteTarget?.name ?? ''}" khỏi danh mục chi nhánh. Mã QR liên quan sẽ không còn hiệu lực.`}
        confirmLabel="Xóa phòng"
        cancelLabel="Hủy"
        tone="danger"
        loading={deleteRoomMut.busy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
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
  filterGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  filterItem: { flexGrow: 1, flexBasis: 185, minWidth: 165 },
  searchFlex: { flex: 1, minWidth: 220 },
  roomList: { gap: Spacing.sm },
  roomCard: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  metaStrip: {
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    gap: 3,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
    alignItems: 'center',
  },
});
