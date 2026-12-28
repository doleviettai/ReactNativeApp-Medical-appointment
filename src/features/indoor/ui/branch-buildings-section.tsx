import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { resolveBuildingStatus } from '@/core/data/indoor-repository';
import type { BuildingDependencies, IndoorBuilding } from '@/core/domain/indoor-types';
import type { EntityLifecycleStatus } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import {
  useAdminCheckBuildingDependencies,
  useAdminDeleteBuilding,
  useAdminIndoorOverview,
  useAdminSaveBuilding,
  useAdminSetBuildingStatus,
} from '@/features/indoor/hooks/use-indoor';
import { ENTITY_STATUS_LABEL } from '@/features/indoor/ui/indoor-labels';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

export interface BranchBuildingsSectionProps {
  adminId: string;
  branchId: string;
  branchName: string;
}

export function BranchBuildingsSection({ adminId, branchId, branchName }: BranchBuildingsSectionProps) {
  const theme = useTheme();
  const toast = useToast();

  const { data: overview, reload } = useAdminIndoorOverview(adminId, branchId);
  const saveBldMut = useAdminSaveBuilding();
  const setStatusMut = useAdminSetBuildingStatus();
  const checkDepsMut = useAdminCheckBuildingDependencies();
  const deleteBldMut = useAdminDeleteBuilding();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<IndoorBuilding | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [zoneName, setZoneName] = useState('');
  const [description, setDescription] = useState('');
  const [expectedFloors, setExpectedFloors] = useState('3');
  const [displayInfo, setDisplayInfo] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<IndoorBuilding | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<BuildingDependencies | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const buildings = useMemo(() => overview?.buildings ?? [], [overview]);
  const floors = useMemo(() => overview?.floors ?? [], [overview]);

  const floorCountByBld = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of floors) map.set(f.building_id, (map.get(f.building_id) ?? 0) + 1);
    return map;
  }, [floors]);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setName('');
    setZoneName('');
    setDescription('');
    setExpectedFloors('3');
    setDisplayInfo('');
    setFormOpen(true);
  };

  const openEdit = (b: IndoorBuilding) => {
    setEditing(b);
    setCode(b.code);
    setName(b.name);
    setZoneName(b.zone_name);
    setDescription(b.description);
    setExpectedFloors(String(b.expected_floors ?? 1));
    setDisplayInfo(b.display_info ?? '');
    setFormOpen(true);
  };

  const handleSave = async () => {
    if (!code.trim() || !name.trim()) {
      toast({ tone: 'error', title: 'Thiếu thông tin tòa nhà', description: 'Vui lòng nhập mã tòa nhà và tên tòa nhà.' });
      return;
    }
    const res = await saveBldMut.run(adminId, {
      id: editing?.id,
      branch_id: branchId,
      code: code.trim().toUpperCase(),
      name: name.trim(),
      zone_name: zoneName.trim(),
      description: description.trim(),
      expected_floors: Math.max(0, Number(expectedFloors) || 0),
      display_info: displayInfo.trim(),
      status: editing ? resolveBuildingStatus(editing) : 'active',
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setFormOpen(false);
    reload();
    toast({ tone: 'success', title: editing ? 'Đã cập nhật tòa nhà' : 'Đã thêm tòa nhà mới', description: `${res.value.name} (${res.value.code})` });
  };

  const handleChangeStatus = async (b: IndoorBuilding, nextStatus: EntityLifecycleStatus, reason: string) => {
    const key = `status:${b.id}:${nextStatus}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await setStatusMut.run(adminId, b.id, nextStatus, reason);
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      reload();
      toast({ tone: 'success', title: `Đã chuyển "${b.name}" sang ${ENTITY_STATUS_LABEL[nextStatus].label}` });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const openDeleteCheck = async (b: IndoorBuilding) => {
    setDeleteTarget(b);
    setDeleteDeps(null);
    setDeleteReason('');
    const res = await checkDepsMut.run(adminId, b.id);
    if (res.ok) {
      setDeleteDeps(res.value);
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      setDeleteTarget(null);
    }
  };

  const handleConfirmDelete = async (mode: 'hard' | 'soft') => {
    if (!deleteTarget) return;
    const key = `delete:${deleteTarget.id}:${mode}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await deleteBldMut.run(adminId, deleteTarget.id, mode, deleteReason.trim() || 'Admin xóa tòa nhà');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      toast({
        tone: 'success',
        title: mode === 'hard' ? 'Đã xóa vĩnh viễn tòa nhà' : 'Đã xóa mềm tòa nhà',
        description: 'Dữ liệu lịch sử vẫn được bảo toàn.',
      });
      setDeleteTarget(null);
      setDeleteDeps(null);
      reload();
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.rowBetween}>
        <View style={styles.flex}>
          <ThemedText type="heading">Tòa nhà trực thuộc: {branchName} ({buildings.length})</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            Quản lý danh sách tòa nhà, trạng thái sửa chữa/lưu trữ và mở sơ đồ tầng trực tiếp.
          </ThemedText>
        </View>
        <Button title="Thêm tòa nhà" icon="add-circle-outline" size="sm" onPress={openCreate} />
      </View>

      {formOpen ? (
        <View style={[styles.formBox, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
          <ThemedText type="smallBold">{editing ? `Chỉnh sửa tòa nhà: ${editing.name}` : 'Thêm tòa nhà mới'}</ThemedText>
          <View style={styles.twoCol}>
            <View style={{ width: 120 }}>
              <TextField label="Mã tòa nhà *" value={code} onChangeText={setCode} placeholder="VD: A" autoCapitalize="characters" />
            </View>
            <View style={styles.flex}>
              <TextField label="Tên tòa nhà *" value={name} onChangeText={setName} placeholder="VD: Tòa nhà A (Khu Khám Bệnh)" />
            </View>
          </View>
          <View style={styles.twoCol}>
            <View style={styles.flex}>
              <TextField label="Khu vực / Vị trí" value={zoneName} onChangeText={setZoneName} placeholder="VD: Khu Trung tâm" />
            </View>
            <View style={{ width: 140 }}>
              <TextField label="Số tầng dự kiến" value={expectedFloors} onChangeText={setExpectedFloors} keyboardType="number-pad" />
            </View>
          </View>
          <TextField label="Mô tả" value={description} onChangeText={setDescription} placeholder="Mô tả chuyên khoa, khu chức năng…" multiline />
          <TextField label="Thông tin hiển thị cho bệnh nhân" value={displayInfo} onChangeText={setDisplayInfo} placeholder="VD: Có thang máy ở sảnh chính" />
          <View style={styles.wrap}>
            <Button title={editing ? 'Lưu thay đổi' : 'Tạo tòa nhà'} size="sm" loading={saveBldMut.busy} onPress={() => void handleSave()} />
            <Button title="Hủy" size="sm" variant="secondary" onPress={() => setFormOpen(false)} />
          </View>
        </View>
      ) : null}

      {buildings.length === 0 ? (
        <EmptyState
          icon="business-outline"
          title="Chi nhánh chưa có tòa nhà"
          description="Nhấn 'Thêm tòa nhà' để khởi tạo cấu trúc trước khi thêm tầng và vẽ sơ đồ."
        />
      ) : (
        <View style={styles.list}>
          {buildings.map((b) => {
            const st = resolveBuildingStatus(b);
            const badge = ENTITY_STATUS_LABEL[st];
            const flCount = floorCountByBld.get(b.id) ?? 0;
            return (
              <View key={b.id} style={[styles.item, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <View style={styles.rowBetween}>
                  <ThemedText type="smallBold">
                    {b.name} ({b.code})
                  </ThemedText>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <ThemedText type="caption" style={{ color: badge.color, fontWeight: '700' }}>
                      {badge.label}
                    </ThemedText>
                  </View>
                </View>
                <ThemedText type="caption" themeColor="textSecondary">
                  Khu vực: {b.zone_name || 'Chưa gắn'} · Số tầng: {flCount} (dự kiến {b.expected_floors ?? 1}) · Cập nhật: {fmtDateTime(b.updated_at)}
                </ThemedText>
                {b.description ? (
                  <ThemedText type="caption" themeColor="textTertiary">{b.description}</ThemedText>
                ) : null}
                <View style={styles.wrap}>
                  <Button title="Sửa" size="sm" variant="secondary" onPress={() => openEdit(b)} />
                  <Button
                    title="Sơ đồ tầng"
                    size="sm"
                    variant="secondary"
                    icon="map-outline"
                    onPress={() => router.push({ pathname: '/admin/indoor-maps', params: { branchId, buildingId: b.id } })}
                  />
                  {st === 'active' ? (
                    <Button
                      title="Tạm đóng"
                      size="sm"
                      variant="secondary"
                      loading={busyKey === `status:${b.id}:inactive`}
                      onPress={() => void handleChangeStatus(b, 'inactive', 'Tạm đóng tòa nhà để sửa chữa')}
                    />
                  ) : (
                    <Button
                      title={st === 'archived' ? 'Khôi phục' : 'Mở lại'}
                      size="sm"
                      variant="secondary"
                      loading={busyKey === `status:${b.id}:active`}
                      onPress={() => void handleChangeStatus(b, 'active', 'Kích hoạt lại tòa nhà')}
                    />
                  )}
                  {st !== 'archived' ? (
                    <Button
                      title="Lưu trữ"
                      size="sm"
                      variant="secondary"
                      loading={busyKey === `status:${b.id}:archived`}
                      onPress={() => void handleChangeStatus(b, 'archived', 'Lưu trữ tòa nhà không còn sử dụng')}
                    />
                  ) : null}
                  <Button title="Xóa" size="sm" variant="danger" onPress={() => void openDeleteCheck(b)} />
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Safe Building Delete Modal */}
      <Modal visible={deleteTarget !== null} transparent animationType="fade" onRequestClose={() => setDeleteTarget(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDeleteTarget(null)} accessibilityLabel="Đóng" />
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <ThemedText type="heading">Kiểm tra trước khi xóa tòa nhà</ThemedText>
            <ThemedText type="smallBold">{deleteTarget?.name} ({deleteTarget?.code})</ThemedText>
            {deleteDeps ? (
              <>
                <View style={[styles.depBox, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                  <ThemedText type="caption">• Số tầng trực thuộc: {deleteDeps.floors}</ThemedText>
                  <ThemedText type="caption">• Số phòng trên sơ đồ: {deleteDeps.rooms}</ThemedText>
                  <ThemedText type="caption">• Điểm định tuyến (nodes): {deleteDeps.nodes} · Đoạn đường (edges): {deleteDeps.edges}</ThemedText>
                  <ThemedText type="caption">• Mã QR đang hoạt động: {deleteDeps.qrs}</ThemedText>
                  <ThemedText type="caption">• Bác sĩ / Lịch hẹn liên quan: {deleteDeps.doctors} bác sĩ · {deleteDeps.appointments} lịch hẹn</ThemedText>
                </View>
                {!deleteDeps.canHardDelete ? (
                  <Notice tone="warning">
                    Tòa nhà đang có dữ liệu phụ thuộc nên không được xóa cứng (không cascade delete). Bạn có thể Tạm ngưng, Lưu trữ hoặc Xóa mềm để giữ nguyên lịch sử.
                  </Notice>
                ) : (
                  <Notice tone="info">Tòa nhà chưa có dữ liệu phụ thuộc, đủ điều kiện xóa vĩnh viễn.</Notice>
                )}
                <TextField label="Lý do xử lý" value={deleteReason} onChangeText={setDeleteReason} placeholder="Nhập lý do kiểm toán…" />
                <View style={styles.wrap}>
                  {deleteTarget ? (
                    <>
                      <Button
                        title="Tạm ngưng"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `status:${deleteTarget.id}:inactive`}
                        onPress={async () => {
                          await handleChangeStatus(deleteTarget, 'inactive', deleteReason.trim() || 'Tạm ngưng tòa nhà');
                          setDeleteTarget(null);
                        }}
                      />
                      <Button
                        title="Lưu trữ thay vì xóa"
                        size="sm"
                        variant="secondary"
                        loading={busyKey === `status:${deleteTarget.id}:archived`}
                        onPress={async () => {
                          await handleChangeStatus(deleteTarget, 'archived', deleteReason.trim() || 'Lưu trữ thay vì xóa');
                          setDeleteTarget(null);
                        }}
                      />
                    </>
                  ) : null}
                  <Button
                    title="Xóa mềm (giữ lịch sử)"
                    size="sm"
                    variant="secondary"
                    loading={deleteTarget ? busyKey === `delete:${deleteTarget.id}:soft` : false}
                    onPress={() => void handleConfirmDelete('soft')}
                  />
                  {deleteDeps.canHardDelete ? (
                    <Button
                      title="Xóa vĩnh viễn"
                      size="sm"
                      variant="danger"
                      loading={deleteTarget ? busyKey === `delete:${deleteTarget.id}:hard` : false}
                      onPress={() => void handleConfirmDelete('hard')}
                    />
                  ) : null}
                  <Button title="Đóng" size="sm" variant="secondary" onPress={() => setDeleteTarget(null)} />
                </View>
              </>
            ) : (
              <ThemedText type="caption" themeColor="textSecondary">Đang kiểm tra dữ liệu phụ thuộc…</ThemedText>
            )}
          </View>
        </View>
      </Modal>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  flex: { flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, flexWrap: 'wrap' },
  twoCol: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2, alignItems: 'center' },
  formBox: { padding: Spacing.md, borderRadius: Radius.md, borderWidth: 1, gap: Spacing.sm },
  list: { gap: Spacing.sm },
  item: { padding: Spacing.md, borderRadius: Radius.md, borderWidth: 1, gap: Spacing.xs + 2 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.full },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: Spacing.lg },
  modalCard: { borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.lg, gap: Spacing.md, maxWidth: 520, width: '100%', alignSelf: 'center' },
  depBox: { padding: Spacing.sm, borderRadius: Radius.md, borderWidth: 1, gap: 4 },
});
