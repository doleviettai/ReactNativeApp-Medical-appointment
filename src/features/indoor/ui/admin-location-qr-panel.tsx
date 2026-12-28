import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { IndoorMapBundle } from '@/core/domain/indoor-types';
import type { LocationQrCode, LocationQrType } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { qrToPng } from '@/core/utils/png';
import { encodeQr } from '@/core/utils/qr';
import {
  useAdminCreateLocationQr,
  useAdminLocationQrHistory,
  useAdminLocationQrs,
  useAdminReplaceLocationQr,
  useAdminRevokeLocationQr,
} from '@/features/indoor/hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { savePng } from '@/shared/platform/save-image';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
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

const QR_STATUS_LABEL: Record<LocationQrCode['status'], string> = {
  active: 'Đang hiệu lực',
  revoked: 'Đã thu hồi',
  replaced: 'Đã thay thế',
  expired: 'Đã hết hạn',
};

export function AdminLocationQrPanel({
  adminId,
  branchId,
  bundle,
}: {
  adminId: string;
  branchId: string;
  bundle: IndoorMapBundle | null;
}) {
  const theme = useTheme();
  const toast = useToast();

  const { data: qrs } = useAdminLocationQrs(adminId, branchId);
  const { data: qrHistory } = useAdminLocationQrHistory(adminId, branchId);
  const createMut = useAdminCreateLocationQr();
  const revokeMut = useAdminRevokeLocationQr();
  const replaceMut = useAdminReplaceLocationQr();

  const [qrType, setQrType] = useState<Exclude<LocationQrType, 'doctor_room'>>('indoor_location');
  const [label, setLabel] = useState('');
  const [hint, setHint] = useState('');
  const [buildingId, setBuildingId] = useState<string>('');
  const [floorId, setFloorId] = useState<string>('');
  const [roomId, setRoomId] = useState<string>('');
  const [nodeId, setNodeId] = useState<string>('');
  const [previewQrId, setPreviewQrId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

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
          (o.object_type === 'room' || o.object_type === 'reception') &&
          (!floorId || o.floor_id === floorId),
      ),
    [bundle, floorId],
  );
  const nodes = useMemo(
    () => (bundle?.nodes ?? []).filter((n) => n.is_active && (!floorId || n.floor_id === floorId)),
    [bundle, floorId],
  );

  const previewQr = useMemo(
    () => (qrs ?? []).find((q) => q.id === previewQrId) ?? null,
    [qrs, previewQrId],
  );

  const handleCreate = async () => {
    if (createMut.busy) return;
    if (!label.trim()) {
      toast({ tone: 'error', title: 'Thiếu nhãn hiển thị cho mã QR' });
      return;
    }
    const selectedRoom = rooms.find((r) => r.id === roomId) ?? null;
    const res = await createMut.run(adminId, {
      qr_type: qrType,
      branch_id: branchId,
      building_id: buildingId || selectedRoom?.building_id || null,
      floor_id: floorId || selectedRoom?.floor_id || null,
      room_object_id: selectedRoom?.id ?? null,
      room_code: selectedRoom?.code ?? '',
      node_id: nodeId || selectedRoom?.entry_node_id || null,
      map_version_id: bundle?.version.id ?? null,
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
    toast({ tone: 'success', title: 'Đã tạo mã QR định vị trên Supabase', description: res.value.label });
  };

  const handleRevoke = async (qr: LocationQrCode) => {
    if (revokeMut.busy) return;
    const res = await revokeMut.run(adminId, qr.id, revokeReason.trim() || 'Admin thu hồi mã QR');
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    toast({ tone: 'info', title: 'Đã thu hồi mã QR', description: 'Mã QR cũ sẽ bị từ chối ngay khi bệnh nhân quét.' });
  };

  const handleReplace = async (qr: LocationQrCode) => {
    if (replaceMut.busy) return;
    const res = await replaceMut.run(adminId, qr.id, revokeReason.trim() || 'Admin cấp mã QR thay thế');
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    setPreviewQrId(res.value.id);
    toast({ tone: 'success', title: 'Đã tạo mã QR thay thế', description: `Phiên bản mới v${res.value.version}. Mã cũ đã bị vô hiệu hóa.` });
  };

  const handleDownloadPng = async (qr: LocationQrCode) => {
    const cells = encodeQr(qr.token);
    if (!cells) {
      toast({ tone: 'error', title: 'Không thể tạo ảnh QR' });
      return;
    }
    const png = qrToPng(cells, 8, 4);
    const filename = `qr-${qr.qr_type}-${qr.id.slice(0, 10)}.png`;
    const saved = await savePng(filename, png);
    toast({
      tone: saved === 'saved' ? 'success' : 'error',
      title: saved === 'saved' ? 'Đã lưu ảnh QR (PNG)' : 'Không thể lưu ảnh QR',
      description: saved === 'saved' ? filename : 'Kiểm tra quyền lưu ảnh của thiết bị.',
    });
  };

  return (
    <Card style={styles.card}>
      <ThemedText type="heading">Quản lý QR Code toàn hệ thống ({qrs?.length ?? 0})</ThemedText>
      <Notice tone="info">
        Mỗi mã QR chỉ chứa token xác thực ngẫu nhiên (CCQR:v1:...) liên kết với bản ghi Supabase — không nhúng dữ liệu nhạy cảm. Mã bị thu hồi hoặc thay thế sẽ ngừng hoạt động ngay lập tức.
      </Notice>

      <ThemedText type="smallBold">Loại mã QR cần tạo</ThemedText>
      <View style={styles.chipRow}>
        {QR_TYPE_OPTIONS.map((opt) => (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            onPress={() => setQrType(opt.id)}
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

      {buildings.length > 0 && qrType !== 'branch' ? (
        <View style={styles.chipRow}>
          {buildings.map((b) => (
            <Pressable
              key={b.id}
              accessibilityRole="button"
              onPress={() => {
                setBuildingId(b.id === buildingId ? '' : b.id);
                setFloorId('');
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: buildingId === b.id ? theme.primary : theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: buildingId === b.id ? '#FFFFFF' : theme.text }}>
                {b.name}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {floors.length > 0 && qrType !== 'branch' && qrType !== 'building' ? (
        <View style={styles.chipRow}>
          {floors.map((f) => (
            <Pressable
              key={f.id}
              accessibilityRole="button"
              onPress={() => setFloorId(f.id === floorId ? '' : f.id)}
              style={[
                styles.chip,
                {
                  backgroundColor: floorId === f.id ? theme.primary : theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: floorId === f.id ? '#FFFFFF' : theme.text }}>
                {f.name}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {(qrType === 'room' || qrType === 'reception') && rooms.length > 0 ? (
        <View style={styles.chipRow}>
          {rooms.slice(0, 12).map((r) => (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              onPress={() => {
                setRoomId(r.id);
                if (!label.trim()) setLabel(`${r.code ? r.code + ' · ' : ''}${r.name}`);
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: roomId === r.id ? theme.primary : theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: roomId === r.id ? '#FFFFFF' : theme.text }}>
                {r.code || r.name}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {qrType === 'indoor_location' && nodes.length > 0 ? (
        <View style={styles.chipRow}>
          {nodes.slice(0, 10).map((n) => (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              onPress={() => {
                setNodeId(n.id);
                if (!label.trim()) setLabel(n.label || n.id);
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: nodeId === n.id ? theme.primary : theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <ThemedText type="caption" style={{ color: nodeId === n.id ? '#FFFFFF' : theme.text }}>
                {n.label || n.id}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      ) : null}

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
              onPress={() => void handleDownloadPng(previewQr)}
            />
            <Button title="Đóng xem trước" size="sm" variant="ghost" onPress={() => setPreviewQrId(null)} />
          </View>
        </View>
      ) : null}

      <TextField
        label="Lý do thu hồi / thay thế QR (tùy chọn)"
        value={revokeReason}
        onChangeText={setRevokeReason}
        placeholder="VD: Hỏng tem dán / đổi vị trí quầy"
      />

      {(qrs ?? []).map((qr) => (
        <View key={qr.id} style={[styles.qrRow, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
          <View style={styles.flex}>
            <ThemedText type="smallBold">
              {qr.label} · v{qr.version}
            </ThemedText>
            <ThemedText
              type="caption"
              themeColor={qr.status === 'active' ? 'success' : 'danger'}>
              {qr.qr_type} · {QR_STATUS_LABEL[qr.status]} · Tạo bởi {qr.created_by_role}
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
            <Button title="PNG" icon="download-outline" size="sm" variant="secondary" onPress={() => void handleDownloadPng(qr)} />
            {qr.status === 'active' ? (
              <>
                <Button
                  title="Thay thế"
                  size="sm"
                  variant="secondary"
                  loading={replaceMut.busy}
                  onPress={() => void handleReplace(qr)}
                />
                <Button
                  title="Thu hồi"
                  size="sm"
                  variant="danger"
                  loading={revokeMut.busy}
                  onPress={() => void handleRevoke(qr)}
                />
              </>
            ) : null}
          </View>
        </View>
      ))}

      {(qrHistory ?? []).length > 0 ? (
        <View style={styles.historyBox}>
          <ThemedText type="smallBold">Lịch sử tạo & thay đổi QR ({qrHistory!.length})</ThemedText>
          {qrHistory!.slice(0, 10).map((h) => (
            <ThemedText key={h.id} type="caption" themeColor="textSecondary">
              • [{fmtDateTime(h.created_at)}] {h.action} ({h.actor_name || h.actor_role}): {h.reason}
            </ThemedText>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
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
});
