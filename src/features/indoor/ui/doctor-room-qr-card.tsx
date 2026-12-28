import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { LocationQrCode } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { qrToPng } from '@/core/utils/png';
import { encodeQr } from '@/core/utils/qr';
import {
  useDoctorCreateRoomQr,
  useDoctorQrWorkspace,
  useDoctorRevokeMyQr,
} from '@/features/indoor/hooks/use-indoor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { savePng } from '@/shared/platform/save-image';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { QrCode } from '@/shared/ui/qr-code';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const STATUS_LABEL: Record<LocationQrCode['status'], string> = {
  active: 'Đang hiệu lực',
  revoked: 'Đã thu hồi',
  replaced: 'Đã thay thế',
  expired: 'Đã hết hạn',
};

export function DoctorRoomQrCard({ userId }: { userId: string }) {
  const theme = useTheme();
  const toast = useToast();
  const { data: workspace, loading, reload } = useDoctorQrWorkspace(userId);
  const createMut = useDoctorCreateRoomQr();
  const revokeMut = useDoctorRevokeMyQr();

  const handleGenerate = async (forceNew: boolean) => {
    if (createMut.busy) return;
    const res = await createMut.run(userId, { forceNew, expiresDays: 90 });
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    reload();
    toast({
      tone: 'success',
      title: forceNew ? 'Đã tạo mã QR phòng khám mới' : 'Đã sinh mã QR phòng khám',
      description: forceNew
        ? `Phiên bản v${res.value.version}. Mã QR cũ đã bị vô hiệu hóa ngay lập tức.`
        : 'Bệnh nhân có thể quét mã này để xem thông tin bác sĩ và định vị phòng khám.',
    });
  };

  const handleRevoke = async (qr: LocationQrCode) => {
    if (revokeMut.busy) return;
    const res = await revokeMut.run(userId, qr.id, 'Bác sĩ chủ động thu hồi mã QR');
    if (!res.ok) {
      toast({ tone: 'error', ...ERROR_MESSAGE[res.code] });
      return;
    }
    reload();
    toast({ tone: 'info', title: 'Đã thu hồi mã QR phòng khám', description: 'Bệnh nhân quét mã cũ sẽ nhận thông báo mã không còn hiệu lực.' });
  };

  const handleDownload = async (qr: LocationQrCode) => {
    const cells = encodeQr(qr.token);
    if (!cells) {
      toast({ tone: 'error', title: 'Không thể tạo ảnh QR' });
      return;
    }
    const png = qrToPng(cells, 10, 4);
    const filename = `qr-doctor-${qr.room_code || qr.id.slice(0, 8)}.png`;
    const saved = await savePng(filename, png);
    const ok = saved === 'saved' || saved === 'downloaded';
    toast({
      tone: ok ? 'success' : 'error',
      title: ok ? (saved === 'downloaded' ? 'Đã tải ảnh QR để in' : 'Đã lưu ảnh QR để in') : 'Không thể lưu ảnh QR',
      description: ok ? filename : 'Kiểm tra quyền lưu ảnh của thiết bị.',
    });
  };

  if (loading && !workspace) {
    return (
      <Card style={styles.card}>
        <ActivityIndicator color={theme.primary} />
      </Card>
    );
  }

  if (!workspace) return null;

  const activeQr = workspace.activeQr;
  const canGenerate = workspace.isActive && Boolean(workspace.branchId) && Boolean(workspace.roomCode);

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <Avatar name={workspace.fullName || 'Bác sĩ'} url={workspace.avatarUrl || undefined} size={52} />
        <View style={styles.flex}>
          <ThemedText type="heading">QR cá nhân & Phòng khám</ThemedText>
          <ThemedText type="smallBold">
            BS. {workspace.fullName} · {workspace.specialtyName || 'Chuyên khoa'}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {workspace.branchName || 'Chưa gắn cơ sở'}
            {workspace.buildingName ? ` · ${workspace.buildingName}` : ''}
            {workspace.floorName ? ` · ${workspace.floorName}` : ''}
            {workspace.roomCode ? ` · Phòng ${workspace.roomCode}` : ''}
          </ThemedText>
          <ThemedText type="caption" themeColor="textTertiary">
            Lịch làm việc sắp tới: {workspace.upcomingSlotCount} khung giờ mở
          </ThemedText>
        </View>
      </View>

      {!canGenerate ? (
        <Notice tone="warning">
          Tài khoản chưa được phân công phòng khám hoạt động tại cơ sở. Liên hệ Quản trị viên để được gắn phòng trước khi sinh mã QR.
        </Notice>
      ) : null}

      {activeQr ? (
        <View style={[styles.qrBox, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
          <View style={styles.qrFrame}>
            {(() => {
              const cells = encodeQr(activeQr.token);
              return cells ? <QrCode cells={cells} cellSize={5} label={activeQr.label} /> : null;
            })()}
          </View>
          <ThemedText type="smallBold" themeColor="primary">
            {activeQr.label} · v{activeQr.version} ({STATUS_LABEL[activeQr.status]})
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" selectable>
            Token: {activeQr.token}
          </ThemedText>
          {activeQr.expires_at ? (
            <ThemedText type="caption" themeColor="textTertiary">
              Hết hạn: {fmtDateTime(activeQr.expires_at)}
            </ThemedText>
          ) : null}
          <View style={styles.btnRow}>
            <Button
              title="Tải & in QR (PNG)"
              icon="download-outline"
              size="sm"
              onPress={() => void handleDownload(activeQr)}
            />
            <Button
              title="Tạo mã mới"
              icon="refresh-outline"
              size="sm"
              variant="secondary"
              loading={createMut.busy}
              onPress={() => void handleGenerate(true)}
            />
            <Button
              title="Thu hồi QR"
              icon="close-circle-outline"
              size="sm"
              variant="danger"
              loading={revokeMut.busy}
              onPress={() => void handleRevoke(activeQr)}
            />
          </View>
        </View>
      ) : (
        <View style={styles.btnRow}>
          <Button
            title="Sinh mã QR phòng khám của tôi"
            icon="qr-code-outline"
            disabled={!canGenerate}
            loading={createMut.busy}
            onPress={() => void handleGenerate(false)}
          />
        </View>
      )}

      {workspace.adminRoomQr ? (
        <Notice tone="info">
          {`Quản trị viên đã phát hành mã QR chính thức cho phòng ${workspace.roomCode} (${workspace.adminRoomQr.label} · v${workspace.adminRoomQr.version}). Bạn có thể dùng mã cá nhân bên dưới cho bệnh nhân tìm đúng bác sĩ mà không ghi đè mã quản trị.`}
        </Notice>
      ) : null}

      <Notice tone="info">
        Bác sĩ chỉ được sinh QR cho đúng phòng được phân công. Khi bệnh nhân quét, hệ thống chỉ hiển thị thông tin công khai (họ tên, chuyên khoa, phòng, tầng, cơ sở) và tự động thu hồi mã cũ nếu phòng làm việc thay đổi.
      </Notice>

      {workspace.history.length > 0 ? (
        <View style={styles.historyBox}>
          <ThemedText type="smallBold">Lịch sử mã QR của bạn ({workspace.history.length})</ThemedText>
          {workspace.history.slice(0, 6).map((q) => (
            <View key={q.id} style={[styles.historyRow, { borderColor: theme.borderSubtle }]}>
              <ThemedText type="caption" themeColor={q.status === 'active' ? 'success' : 'textSecondary'}>
                v{q.version} · {STATUS_LABEL[q.status]} · {q.room_code} · {fmtDateTime(q.created_at)}
              </ThemedText>
              {q.revoke_reason ? (
                <ThemedText type="caption" themeColor="danger">
                  {q.revoke_reason}
                </ThemedText>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  flex: { flex: 1, gap: 2 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  qrBox: {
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
  btnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
    justifyContent: 'center',
  },
  historyBox: { gap: Spacing.xs },
  historyRow: {
    paddingTop: Spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
});
