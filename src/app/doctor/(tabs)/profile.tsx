import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { fmtVND } from '@/core/utils/format';
import { useDoctorBranch } from '@/features/branches/hooks/use-branches';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { ProfilePanel } from '@/features/profile/ui/profile-panel';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { InAppRouteMap } from '@/shared/ui/in-app-route-map';
import { MenuRow } from '@/shared/ui/menu-row';
import { InfoRow } from '@/shared/ui/misc';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** Doctor profile (web: /doctor/profile) + links that the web sidebar used to hold. */
export default function DoctorProfileScreen() {
  const { user, signOut } = useSession();
  const { isOnline, doctorBundle } = useOffline();
  const { data } = useDoctorWorkspace(user?.id);
  const { data: liveBranch } = useDoctorBranch(user?.id);
  if (!user) return null;
  const done = data?.appointments.filter((v) => v.appointment.status === 'completed').length ?? 0;
  const activeBranch = !isOnline && doctorBundle?.branch ? doctorBundle.branch : (liveBranch ?? null);

  return (
    <Screen scroll>
      <Card style={styles.menu}>
        <MenuRow icon="bar-chart-outline" label="Báo cáo" hint="Số ca, tỷ lệ hoàn thành, thời gian khám" onPress={() => router.push('/doctor/reports')} />
        <MenuRow icon="time-outline" label="Nhật ký hoạt động" hint="Các thay đổi trạng thái lịch hẹn gần đây" onPress={() => router.push('/doctor/activity')} />
        <MenuRow icon="map-outline" label="Sơ đồ bệnh viện" hint="Tìm đường nội viện 2D/3D đến các phòng khám" onPress={() => router.push('/doctor/indoor-map')} />
      </Card>
      {data ? (
        <Card style={styles.gap}>
          <View style={styles.between}>
            <ThemedText type="heading">Thông tin chuyên môn</ThemedText>
            <Button title="Sửa" icon="create-outline" size="sm" variant="secondary" onPress={() => router.push('/doctor/professional-form')} />
          </View>
          <InfoRow icon="pulse-outline" label="Chuyên khoa:" value={data.me.specialty?.name ?? 'Chưa cập nhật'} />
          <InfoRow icon="location-outline" label="Phòng khám:" value={data.me.doctor.room || 'Chưa bố trí'} />
          <InfoRow icon="ribbon-outline" iconColor="warning" label="Kinh nghiệm:" value={`${data.me.doctor.years_experience} năm`} />
          <InfoRow icon="cash-outline" iconColor="success" label="Phí khám:" value={fmtVND(data.me.doctor.consultation_fee)} valueColor="success" />
          <ThemedText type="small" themeColor="textSecondary">
            {data.me.doctor.bio || 'Chưa có phần giới thiệu.'}
          </ThemedText>
        </Card>
      ) : null}
      {activeBranch ? (
        <Card style={styles.gap}>
          <View style={styles.between}>
            <ThemedText type="heading">Vị trí chi nhánh làm việc</ThemedText>
            <ThemedText type="caption" themeColor="primary">
              Phiên bản v{activeBranch.location_version}
            </ThemedText>
          </View>
          <InfoRow icon="business-outline" label="Chi nhánh:" value={activeBranch.name} />
          <InfoRow icon="location-outline" label="Địa chỉ:" value={activeBranch.address} />
          {activeBranch.latitude !== null && activeBranch.longitude !== null ? (
            <InfoRow
              icon="compass-outline"
              label="Tọa độ GPS:"
              value={`${activeBranch.latitude.toFixed(6)}, ${activeBranch.longitude.toFixed(6)}`}
            />
          ) : null}
          <InfoRow icon="call-outline" label="Liên hệ:" value={activeBranch.phone || activeBranch.emergency_phone} />
          <InAppRouteMap
            branches={[activeBranch]}
            selectedBranchId={activeBranch.id}
            userCoords={null}
            isOnline={isOnline}
            height={220}
          />
        </Card>
      ) : null}
      <ProfilePanel
        userId={user.id}
        onSignOut={signOut}
        statistics={[
          { label: 'Tổng lịch hẹn', value: data?.appointments.length ?? 0, icon: 'calendar-outline' },
          { label: 'Ca khám hoàn thành', value: done, icon: 'checkmark-circle-outline' },
        ]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.two + 2 },
  menu: { paddingVertical: Spacing.one, paddingHorizontal: Spacing.one },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
});
