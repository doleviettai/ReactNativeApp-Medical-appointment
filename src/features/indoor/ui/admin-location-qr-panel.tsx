import { useMemo, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';

import type { IndoorMapBundle } from '@/core/domain/indoor-types';
import type { LocationQrCode, LocationQrHistory, LocationQrType } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { qrToPng } from '@/core/utils/png';
import { encodeQr } from '@/core/utils/qr';
import {
  useAdminCreateLocationQr,
  useAdminLocationQrHistory,
  useAdminLocationQrs,
  useAdminReactivateLocationQr,
  useAdminReplaceLocationQr,
  useAdminRevokeLocationQr,
  useAdminUpdateLocationQr,
  usePublishedIndoorMap,
} from '@/features/indoor/hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { savePng } from '@/shared/platform/save-image';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Notice } from '@/shared/ui/feedback';
import { SelectField } from '@/shared/ui/select-field';
import { QrCode } from '@/shared/ui/qr-code';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const QR_TYPE_OPTIONS: { id: Exclude<LocationQrType, 'doctor_room'>; label: string }[] = [
  { id: 'branch', label: 'Cơ sở khám' },
  { id: 'building', label: 'Tòa nhà' },
  { id: 'floor', label: 'Tầng' },
  { id: 'indoor_location', label: 'Điểm bắt đầu' },
  { id: 'reception', label: 'Quầy tiếp nhận' },
  { id: 'room', label: 'Phòng khám' },
];

const QR_TYPE_LABEL: Record<LocationQrType, string> = {
  branch: 'Cơ sở khám',
  building: 'Tòa nhà',
  floor: 'Tầng',
  indoor_location: 'Điểm bắt đầu',
  reception: 'Quầy tiếp nhận',
  room: 'Phòng khám',
  doctor_room: 'Phòng bác sĩ',
};

const QR_STATUS_LABEL: Record<LocationQrCode['status'], string> = {
  active: 'Đang hiệu lực',
  revoked: 'Đã thu hồi',
  replaced: 'Đã thay thế',
  expired: 'Đã hết hạn',
};

const QR_HISTORY_ACTION_LABEL: Record<LocationQrHistory['action'], string> = {
  created: 'Tạo mới',
  updated: 'Cập nhật',
  revoked: 'Thu hồi',
  replaced: 'Thay thế',
  reactivated: 'Kích hoạt lại',
  auto_revoked_room_changed: 'Tự thu hồi (đổi phòng)',
};

export function AdminLocationQrPanel({
  adminId,
  branchId,
  bundle: suppliedBundle,
}: {
  adminId: string;
  branchId: string;
  bundle: IndoorMapBundle | null;
}) {
  const theme = useTheme();
  const toast = useToast();
  const { data: publishedBundle } = usePublishedIndoorMap(branchId);
  const bundle = suppliedBundle?.version.status === 'published' ? suppliedBundle : publishedBundle ?? null;
  const replacementInFlight = useRef(new Set<string>());
  const [committedQrs, setCommittedQrs] = useState<LocationQrCode[]>([]);

  const { data: qrs, reload: reloadQrs } = useAdminLocationQrs(adminId, branchId);
  const visibleQrs = useMemo(() => {
    const byId = new Map((qrs ?? []).map((q) => [q.id, q]));
    for (const q of committedQrs) {
      const stored = byId.get(q.id);
      if (!stored || stored.updated_at <= q.updated_at) byId.set(q.id, q);
    }
    return [...byId.values()].filter((q) => q.branch_id === branchId).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [qrs, committedQrs, branchId]);
  const { data: qrHistory, reload: reloadHistory } = useAdminLocationQrHistory(adminId, branchId);
  const createMut = useAdminCreateLocationQr();
  const updateMut = useAdminUpdateLocationQr();
  const revokeMut = useAdminRevokeLocationQr();
  const replaceMut = useAdminReplaceLocationQr();
  const reactivateMut = useAdminReactivateLocationQr();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [qrType, setQrType] = useState<Exclude<LocationQrType, 'doctor_room'>>('indoor_location');
  const [label, setLabel] = useState('');
  const [hint, setHint] = useState('');
  const [buildingId, setBuildingId] = useState<string>('');
  const [floorId, setFloorId] = useState<string>('');
  const [roomId, setRoomId] = useState<string>('');
  const [nodeId, setNodeId] = useState<string>('');
  const [previewQrId, setPreviewQrId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<LocationQrCode | null>(null);
  const [editTarget, setEditTarget] = useState<LocationQrCode | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editHint, setEditHint] = useState('');

  const buildings = useMemo(() => bundle?.buildings ?? [], [bundle]);
  const floors = useMemo(
    () => (bundle?.floors ?? []).filter((f) => !buildingId || f.building_id === buildingId),
    [bundle, buildingId],
  );
  const rooms = useMemo(
    () =>
      (bundle?.objects ?? []).filter(
        (o) =>
          o.is_active &&
          (o.object_type === 'room' || o.object_type === 'doctor_office' || o.object_type === 'reception') &&
          (!floorId || o.floor_id === floorId),
      ),
    [bundle, floorId],
  );
  const nodes = useMemo(
    () => (bundle?.nodes ?? []).filter((n) => n.is_active && (!floorId || n.floor_id === floorId)),
    [bundle, floorId],
  );

  const previewQr = useMemo(
    () => visibleQrs.find((q) => q.id === previewQrId) ?? null,
    [visibleQrs, previewQrId],
  );

  const linkedObjectSummary = (qr: LocationQrCode): string => {
    const parts: string[] = [];
    if (qr.building_id) {
      const b = bundle?.buildings.find((x) => x.id === qr.building_id);
      if (b) parts.push(b.name);
    }
    if (qr.floor_id) {
      const f = bundle?.floors.find((x) => x.id === qr.floor_id);
      if (f) parts.push(f.name);
    }
    if (qr.room_object_id) {
      const r = bundle?.objects.find((x) => x.id === qr.room_object_id);
      if (r) parts.push(r.code ? `${r.code} (${r.name})` : r.name);
    } else if (qr.room_code) {
      parts.push(`Phòng ${qr.room_code}`);
    }
    if (qr.node_id) {
      const n = bundle?.nodes.find((x) => x.id === qr.node_id);
      if (n?.label) parts.push(`Điểm: ${n.label}`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'Toàn chi nhánh';
  };

  const handleCreate = async () => {
    if (createMut.busy) return;
    if (!label.trim()) {
      toast({ tone: 'error', title: 'Thiếu nhãn hiển thị cho mã QR' });
      return;
    }
    const selectedRoom = qrType === 'room' || qrType === 'reception' ? rooms.find((r) => r.id === roomId) ?? null : null;
    const selectedNode = qrType === 'indoor_location' ? nodes.find((n) => n.id === nodeId) ?? null : null;
    if (((qrType === 'room' || qrType === 'reception') && !selectedRoom?.entry_node_id) ||
        (qrType === 'indoor_location' && !selectedNode) || (qrType === 'building' && !buildingId) || (qrType === 'floor' && !floorId)) {
      toast({ tone: 'error', title: 'Chưa chọn vị trí QR hợp lệ', description: 'Chọn đúng tòa nhà, tầng và phòng hoặc điểm định vị trước khi tạo.' });
      return;
    }
    const res = await createMut.run(adminId, {
      qr_type: qrType,
      branch_id: branchId,
      building_id: qrType === 'branch' ? null : selectedRoom?.building_id || selectedNode?.building_id || buildingId || null,
      floor_id: qrType === 'branch' || qrType === 'building' ? null : selectedRoom?.floor_id || selectedNode?.floor_id || floorId || null,
      room_object_id: selectedRoom?.id ?? null,
      room_code: selectedRoom?.code ?? '',
      node_id: selectedNode?.id || selectedRoom?.entry_node_id || null,
      map_version_id: qrType === 'branch' ? null : bundle?.version.id ?? null,
      label: label.trim(),
      location_hint: hint.trim(),
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setLabel('');
    setHint('');
    setPreviewQrId(res.value.id);
    reloadQrs();
    reloadHistory();
    toast({ tone: 'success', title: 'Đã lưu mã QR định vị', description: res.value.label });
  };

  const handleSaveEdit = async () => {
    if (!editTarget || updateMut.busy) return;
    if (!editLabel.trim()) {
      toast({ tone: 'error', title: 'Tên / nhãn QR không được để trống' });
      return;
    }
    const res = await updateMut.run(adminId, editTarget.id, {
      label: editLabel.trim(),
      location_hint: editHint.trim(),
    });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setEditTarget(null);
    reloadQrs();
    reloadHistory();
    toast({ tone: 'success', title: 'Đã cập nhật thông tin QR', description: res.value.label });
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    const qr = revokeTarget;
    const key = `revoke:${qr.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await revokeMut.run(adminId, qr.id, revokeReason.trim() || 'Admin thu hồi mã QR');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      setRevokeTarget(null);
      reloadQrs();
      reloadHistory();
      toast({ tone: 'info', title: 'Đã thu hồi mã QR', description: 'Mã QR cũ sẽ bị từ chối ngay khi bệnh nhân quét.' });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleReplace = async (qr: LocationQrCode) => {
    const key = `replace:${qr.id}`;
    if (replacementInFlight.current.has(qr.id) || qr.status === 'replaced') return;
    replacementInFlight.current.add(qr.id);
    setBusyKey(key);
    try {
      const res = await replaceMut.run(adminId, qr.id, revokeReason.trim() || 'Admin cấp mã QR thay thế');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      setCommittedQrs((previous) => [...previous.filter((q) => q.id !== qr.id && q.id !== res.value.id), { ...qr, status: 'replaced', replaced_by_id: res.value.id, updated_at: res.value.updated_at }, res.value]);
      setPreviewQrId(res.value.id);
      reloadQrs();
      reloadHistory();
      toast({ tone: 'success', title: 'Đã tạo mã QR thay thế', description: `Phiên bản mới v${res.value.version}. Mã cũ đã bị vô hiệu hóa.` });
    } finally {
      replacementInFlight.current.delete(qr.id);
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleReactivate = async (qr: LocationQrCode) => {
    const key = `reactivate:${qr.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await reactivateMut.run(adminId, qr.id, revokeReason.trim() || 'Admin kích hoạt lại mã QR');
      if (!res.ok) {
        toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
        return;
      }
      reloadQrs();
      reloadHistory();
      toast({ tone: 'success', title: 'Đã kích hoạt lại mã QR', description: res.value.label });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleDownloadPng = async (qr: LocationQrCode) => {
    const key = `download:${qr.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const cells = encodeQr(qr.token);
      if (!cells) {
        toast({ tone: 'error', title: 'Không thể tạo ảnh QR' });
        return;
      }
      const png = qrToPng(cells, 10, 4);
      const filename = `qr-${qr.qr_type}-${qr.id.slice(0, 10)}.png`;
      const saved = await savePng(filename, png);
      const ok = saved === 'saved' || saved === 'downloaded';
      toast({
        tone: ok ? 'success' : 'error',
        title: ok ? (saved === 'downloaded' ? 'Đã tải ảnh QR (PNG)' : 'Đã lưu ảnh QR (PNG)') : 'Không thể lưu ảnh QR',
        description: ok ? filename : 'Kiểm tra quyền lưu ảnh của thiết bị.',
      });
    } finally {
      setBusyKey((cur) => (cur === key ? null : cur));
    }
  };

  return (
    <Card style={styles.card}>
      <ThemedText type="heading">Quản lý QR Code toàn hệ thống ({visibleQrs.length})</ThemedText>
      <Notice tone="info">
        Mỗi mã QR chỉ chứa token xác thực ngẫu nhiên (CCQR:v1:...) liên kết với bản ghi Supabase — không nhúng dữ liệu nhạy cảm. Mã bị thu hồi hoặc thay thế sẽ ngừng hoạt động ngay lập tức.
      </Notice>

      <ThemedText type="smallBold">Loại mã QR cần tạo</ThemedText>
      <View style={styles.chipRow}>
        {QR_TYPE_OPTIONS.map((opt) => (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            onPress={() => { setQrType(opt.id); setRoomId(''); setNodeId(''); }}
            style={[
              styles.chip,
              {
                backgroundColor: qrType === opt.id ? theme.primary : theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <ThemedText type="caption" style={{ color: qrType === opt.id ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
              {opt.label}
            </ThemedText>
          </Pressable>
        ))}
      </View>

      {qrType !== 'branch' ? <SelectField
        label="Tòa nhà của QR" value={buildingId} options={buildings.map((b) => ({ value: b.id, label: b.name }))}
        onChange={(value) => { setBuildingId(value); setFloorId(''); setRoomId(''); setNodeId(''); }}
      /> : null}
      {qrType !== 'branch' && qrType !== 'building' ? <SelectField
        label="Tầng của QR" value={floorId} options={floors.map((f) => ({ value: f.id, label: f.name }))}
        onChange={(value) => { setFloorId(value); setRoomId(''); setNodeId(''); }}
      /> : null}
      {qrType === 'room' || qrType === 'reception' ? <SelectField
        label="Phòng / quầy liên kết QR" value={roomId}
        options={rooms.map((r) => ({ value: r.id, label: r.code + ' · ' + r.name }))}
        onChange={(value) => { setRoomId(value); const room = rooms.find((r) => r.id === value); if (room && !label.trim()) setLabel(room.code + ' · ' + room.name); }}
      /> : null}
      {qrType === 'indoor_location' ? <SelectField
        label="Điểm định vị của QR" value={nodeId} options={nodes.map((n) => ({ value: n.id, label: n.label || n.id }))}
        onChange={(value) => { setNodeId(value); const node = nodes.find((n) => n.id === value); if (node && !label.trim()) setLabel(node.label); }}
      /> : null}

      <TextField
        label="Tên điểm / Nhãn QR *"
        value={label}
        onChangeText={setLabel}
        placeholder="VD: Cổng chính cơ sở Đà Nẵng / Quầy tiếp nhận tầng 1"
      />
      <TextField
        label="Ghi chú vị trí dán QR"
        value={hint}
        onChangeText={setHint}
        placeholder="VD: Dán tại cột bên phải cửa thang máy"
      />
      <Button
        title="Sinh mã QR mới"
        icon="qr-code-outline"
        loading={createMut.busy}
        onPress={() => void handleCreate()}
      />

      {previewQr ? (
        <View style={[styles.previewBox, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
          <ThemedText type="smallBold" themeColor="primary">
            Xem trước QR: {previewQr.label} (v{previewQr.version} · {QR_STATUS_LABEL[previewQr.status]})
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            Liên kết: {linkedObjectSummary(previewQr)}
          </ThemedText>
          <View style={styles.qrFrame}>
            {(() => {
              const cells = encodeQr(previewQr.token);
              return cells ? <QrCode cells={cells} cellSize={5} label={previewQr.label} /> : null;
            })()}
          </View>
          <ThemedText type="caption" selectable>
            Token: {previewQr.token}
          </ThemedText>
          <View style={styles.chipRow}>
            <Button
              title="Tải ảnh PNG"
              icon="download-outline"
              size="sm"
              loading={busyKey === `download:${previewQr.id}`}
              onPress={() => void handleDownloadPng(previewQr)}
            />
            <Button title="Đóng xem trước" size="sm" variant="ghost" onPress={() => setPreviewQrId(null)} />
          </View>
        </View>
      ) : null}

      <TextField
        label="Lý do thu hồi / thay thế / kích hoạt lại QR (tùy chọn)"
        value={revokeReason}
        onChangeText={setRevokeReason}
        placeholder="VD: Hỏng tem dán / đổi vị trí quầy"
      />

      <FlatList
        data={visibleQrs}
        keyExtractor={(qr) => qr.id}
        style={styles.qrList}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        renderItem={({ item: qr }) => (
        <View key={qr.id} testID={'location-qr-row-' + qr.id} style={[styles.qrRow, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
          <View style={styles.flex}>
            <ThemedText type="smallBold">
              {qr.label} · v{qr.version}
            </ThemedText>
            <ThemedText
              type="caption"
              themeColor={qr.status === 'active' ? 'success' : 'danger'}>
              {QR_TYPE_LABEL[qr.qr_type] ?? qr.qr_type} · {QR_STATUS_LABEL[qr.status]} · Tạo bởi {qr.created_by_role}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Đối tượng liên kết: {linkedObjectSummary(qr)}
              {qr.location_hint ? ` · Vị trí: ${qr.location_hint}` : ''}
            </ThemedText>
            <ThemedText type="caption" themeColor="textTertiary" selectable>
              {qr.token}
            </ThemedText>
            {qr.revoke_reason ? (
              <ThemedText type="caption" themeColor="danger">
                Lý do: {qr.revoke_reason}
              </ThemedText>
            ) : null}
          </View>
          <View style={styles.chipRow}>
            <Button title="Xem QR" size="sm" variant="secondary" onPress={() => setPreviewQrId(qr.id)} />
            <Button
              title="PNG"
              icon="download-outline"
              size="sm"
              variant="secondary"
              loading={busyKey === `download:${qr.id}`}
              onPress={() => void handleDownloadPng(qr)}
            />
            <Button
              title="Sửa"
              icon="create-outline"
              size="sm"
              variant="secondary"
              onPress={() => {
                setEditTarget(qr);
                setEditLabel(qr.label);
                setEditHint(qr.location_hint);
              }}
            />
            {qr.status === 'active' ? (
              <>
                <Button
                  title="Thay thế"
                  size="sm"
                  variant="secondary"
                  loading={busyKey === `replace:${qr.id}`}
                  onPress={() => void handleReplace(qr)}
                />
                <Button
                  title="Thu hồi"
                  size="sm"
                  variant="danger"
                  loading={busyKey === `revoke:${qr.id}`}
                  onPress={() => setRevokeTarget(qr)}
                />
              </>
            ) : (
              <>
                {qr.status === 'revoked' ? (
                  <Button
                    title="Kích hoạt lại"
                    size="sm"
                    variant="secondary"
                    loading={busyKey === `reactivate:${qr.id}`}
                    onPress={() => void handleReactivate(qr)}
                  />
                ) : null}
                {qr.status !== 'replaced' ? <Button
                  title="Cấp lại"
                  size="sm"
                  variant="secondary"
                  loading={busyKey === `replace:${qr.id}`}
                  onPress={() => void handleReplace(qr)}
                /> : <ThemedText type="caption" themeColor="textSecondary">Đã cấp mã mới và lưu</ThemedText>}
              </>
            )}
          </View>
        </View>
      )}
      />

      {(qrHistory ?? []).length > 0 ? (
        <View style={styles.historyBox}>
          <ThemedText type="smallBold">Lịch sử tạo & thay đổi QR ({qrHistory!.length})</ThemedText>
          {qrHistory!.slice(0, 12).map((h) => (
            <ThemedText key={h.id} type="caption" themeColor="textSecondary">
              • [{fmtDateTime(h.created_at)}] {QR_HISTORY_ACTION_LABEL[h.action] ?? h.action} ({h.actor_name || h.actor_role}): {h.reason}
            </ThemedText>
          ))}
        </View>
      ) : null}

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Xác nhận thu hồi mã QR?"
        message={`Mã QR "${revokeTarget?.label ?? ''}" sẽ ngừng hiệu lực ngay lập tức và bệnh nhân không thể dùng mã này để định vị hoặc truy cập thông tin nữa.`}
        confirmLabel="Xác nhận thu hồi"
        cancelLabel="Hủy"
        tone="danger"
        loading={revokeTarget !== null && busyKey === `revoke:${revokeTarget.id}`}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => void handleConfirmRevoke()}
      />

      <Modal visible={editTarget !== null} transparent animationType="fade" onRequestClose={() => setEditTarget(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditTarget(null)} accessibilityLabel="Đóng" />
          <Card style={styles.modalCard}>
            <ThemedText type="heading">Chỉnh sửa thông tin QR</ThemedText>
            <TextField label="Tên điểm / Nhãn QR *" value={editLabel} onChangeText={setEditLabel} />
            <TextField
              label="Ghi chú vị trí dán QR"
              value={editHint}
              onChangeText={setEditHint}
              placeholder="VD: Dán tại cột bên phải cửa thang máy"
            />
            <View style={styles.chipRow}>
              <Button title="Lưu thay đổi" loading={updateMut.busy} onPress={() => void handleSaveEdit()} />
              <Button title="Hủy" variant="ghost" onPress={() => setEditTarget(null)} />
            </View>
          </Card>
        </View>
      </Modal>
    </Card>
  );
}

const styles = StyleSheet.create({
  qrList: { maxHeight: 560 },
  card: { gap: Spacing.md },
  flex: { flex: 1 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs + 2, alignItems: 'center' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center',
  },
  previewBox: {
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: Spacing.sm,
  },
  qrFrame: {
    backgroundColor: '#FFFFFF',
    padding: Spacing.sm,
    borderRadius: Radius.md,
  },
  qrRow: {
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: Spacing.sm,
  },
  historyBox: {
    gap: 4,
    paddingTop: Spacing.xs,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  modalCard: {
    gap: Spacing.md,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
});
