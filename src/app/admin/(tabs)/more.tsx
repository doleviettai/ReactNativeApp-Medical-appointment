import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useSession } from '@/shared/session/session';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { refundsToPay, transfersToCheck } from '@/features/billing/model/billing';
import { Spacing } from '@/shared/theme/theme';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { MenuRow } from '@/shared/ui/menu-row';
import { OwnAvatar } from '@/shared/ui/own-avatar';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** The rest of the web admin sidebar (QUẢN LÝ + HỆ THỐNG groups) as a menu. */
export default function AdminMoreScreen() {
  const { user, signOut } = useSession();
  const { data } = useAdminSnapshot();
  const [leaving, setLeaving] = useState(false);
  if (!user) return null;

  const freeSlots = data?.slots.filter((s) => !s.is_booked).length;
  return (
    <Screen scroll>
      <Card style={styles.me}>
        <OwnAvatar user={user} size={52} />
        <View style={styles.flex}>
          <ThemedText type="heading">{user.full_name}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Quản trị viên · {user.email}
          </ThemedText>
        </View>
      </Card>

      <ThemedText type="caption" themeColor="textTertiary">
        QUẢN LÝ
      </ThemedText>
      <Card padded={false} style={styles.group}>
        <MenuRow
          icon="qr-code-outline"
          label="Tiếp nhận bệnh nhân"
          hint="Quét mã QR khi bệnh nhân đến và xem thứ tự khám"
          onPress={() => router.push('/admin/check-in')}
        />
        <MenuRow
          icon="wallet-outline"
          label="Thu ngân"
          hint="Thu tiền, kiểm tra chuyển khoản và hoàn tiền"
          badge={data ? transfersToCheck(data).length + refundsToPay(data).length : undefined}
          onPress={() => router.push('/admin/cashier')}
        />
        <MenuRow
          icon="time-outline"
          label="Khung giờ"
          hint={freeSlots !== undefined ? `${freeSlots} khung giờ trống trong hệ thống` : 'Tạo và xóa khung giờ khám'}
          onPress={() => router.push('/admin/slots')}
        />
        <MenuRow
          icon="medkit-outline"
          label="Bác sĩ nghỉ & Điều phối"
          hint="Khóa lịch đột xuất và chuyển lịch hàng loạt"
          onPress={() => router.push('/admin/doctor-absence')}
        />
        <MenuRow
          icon="layers-outline"
          label="Chuyên khoa"
          hint={data ? `${data.specialties.length} chuyên khoa` : undefined}
          onPress={() => router.push('/admin/specialties')}
        />
        <MenuRow
          icon="pricetags-outline"
          label="Bảng giá dịch vụ"
          hint="Siêu âm, xét nghiệm và dịch vụ kỹ thuật khác"
          onPress={() => router.push('/admin/services')}
        />
        <MenuRow
          icon="card-outline"
          label="Tài khoản nhận tiền"
          hint="Ngân hàng dùng cho mã QR chuyển khoản"
          onPress={() => router.push('/admin/payment-settings')}
        />
        <MenuRow
          icon="location-outline"
          label="Vị trí phòng khám & Chi nhánh"
          hint="Cập nhật địa chỉ, tọa độ GPS và đồng bộ toàn hệ thống"
          onPress={() => router.push('/admin/branches')}
        />
        <MenuRow
          icon="map-outline"
          label="Bản đồ nội viện (2D/3D)"
          hint="Quản lý tòa nhà, tầng, phòng, mạng lưới định tuyến và mã QR"
          onPress={() => router.push('/admin/indoor-maps')}
        />
      </Card>

      <ThemedText type="caption" themeColor="textTertiary">
        HỆ THỐNG
      </ThemedText>
      <Card padded={false} style={styles.group}>
        <MenuRow icon="shield-checkmark-outline" label="Tài khoản & Vai trò" hint="Phân quyền bệnh nhân, bác sĩ, quản trị viên" onPress={() => router.push('/admin/accounts')} />
        <MenuRow icon="bar-chart-outline" label="Báo cáo" hint="Theo ngày, bác sĩ, chuyên khoa và lý do hủy" onPress={() => router.push('/admin/reports')} />
        <MenuRow icon="analytics-outline" label="Phân tích No-Show & Rủi ro" hint="Tỷ lệ vắng mặt, doanh thu thực thu và chính sách đặt cọc" onPress={() => router.push('/admin/no-show-analytics')} />
        <MenuRow icon="person-circle-outline" label="Hồ sơ cá nhân" hint="Thông tin, ảnh đại diện và mật khẩu của bạn" onPress={() => router.push('/admin/profile')} />
      </Card>

      <Card padded={false} style={styles.group}>
        <MenuRow icon="log-out-outline" label="Đăng xuất" tone="danger" onPress={() => setLeaving(true)} />
      </Card>

      <ConfirmDialog
        open={leaving}
        tone="danger"
        title="Đăng xuất?"
        message="Bạn sẽ cần đăng nhập lại để quản trị hệ thống."
        confirmLabel="Đăng xuất"
        onClose={() => setLeaving(false)}
        onConfirm={() => {
          setLeaving(false);
          signOut();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  me: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  flex: { flex: 1 },
  group: { padding: Spacing.one },
});
