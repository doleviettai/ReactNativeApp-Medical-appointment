import { Stack } from 'expo-router';

import { needsConfirmation } from '@/core/domain/payment-rules';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { useUnreadCount } from '@/features/notifications/hooks/use-notifications';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { useSession } from '@/shared/session/session';
import { useTheme } from '@/shared/theme/use-theme';
import { DesktopShell, type SidebarNavItem } from '@/shared/ui/desktop-shell';

/**
 * Doctor portal (web: /doctor, guarded by role "doctor" in the root layout).
 * - Mobile / Tablet / Native App: native Stack + Bottom Tabs.
 * - Desktop Web (>= 1024px): fixed left Sidebar via DesktopShell.
 */
export default function DoctorLayout() {
  const theme = useTheme();
  const { isDesktop } = useResponsiveLayout();
  const unread = useUnreadCount();
  const { user } = useSession();
  const { data } = useDoctorWorkspace(user?.id);
  const pending = data?.appointments.filter(needsConfirmation).length ?? 0;

  const sidebarItems: SidebarNavItem[] = [
    { href: '/doctor', match: '/doctor', exact: true, label: 'Tổng quan hôm nay', icon: 'grid-outline' },
    { href: '/doctor/appointments', match: '/doctor/appointments', label: 'Lịch hẹn của tôi', icon: 'calendar-outline', badge: pending },
    { href: '/doctor/check-in', match: '/doctor/check-in', label: 'Tiếp nhận bệnh nhân', icon: 'qr-code-outline' },
    { href: '/doctor/schedule', match: '/doctor/schedule', label: 'Lịch làm việc', icon: 'time-outline' },
    { href: '/doctor/patients', match: '/doctor/patients', label: 'Bệnh nhân', icon: 'people-outline' },
    { href: '/doctor/reports', match: '/doctor/reports', label: 'Báo cáo', icon: 'bar-chart-outline' },
    { href: '/doctor/activity', match: '/doctor/activity', label: 'Nhật ký hoạt động', icon: 'list-outline' },
    { href: '/doctor/indoor-map', match: '/doctor/indoor-map', label: 'Sơ đồ bệnh viện', icon: 'map-outline' },
    { href: '/doctor/notifications', match: '/doctor/notifications', label: 'Thông báo', icon: 'notifications-outline', badge: unread },
    { href: '/doctor/profile', match: '/doctor/profile', label: 'Hồ sơ bác sĩ', icon: 'person-circle-outline' },
  ];

  return (
    <DesktopShell portalLabel="Không gian Bác sĩ" items={sidebarItems}>
      <Stack
        screenOptions={{
          headerBackTitle: 'Quay lại',
          headerShadowVisible: false,
          headerStyle: { backgroundColor: theme.surface },
          headerTintColor: theme.text,
          headerTitleStyle: { fontWeight: '700', fontSize: 18 },
          contentStyle: { backgroundColor: theme.background },
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="notifications" options={{ title: 'Thông báo', headerShown: !isDesktop }} />
        <Stack.Screen name="check-in" options={{ title: 'Tiếp nhận bệnh nhân', headerShown: !isDesktop }} />
        <Stack.Screen name="appointment/[id]" options={{ title: 'Chi tiết lịch hẹn' }} />
        <Stack.Screen name="patient/[id]" options={{ title: 'Hồ sơ bệnh nhân' }} />
        <Stack.Screen name="reschedule" options={{ title: 'Đổi lịch hẹn' }} />
        <Stack.Screen name="order-services" options={{ title: 'Chỉ định dịch vụ' }} />
        <Stack.Screen name="slot-generator" options={{ title: 'Tạo khung giờ' }} />
        <Stack.Screen name="professional-form" options={{ title: 'Thông tin chuyên môn' }} />
        <Stack.Screen name="reports" options={{ title: 'Báo cáo', headerShown: !isDesktop }} />
        <Stack.Screen name="activity" options={{ title: 'Nhật ký hoạt động', headerShown: !isDesktop }} />
        <Stack.Screen name="indoor-map" options={{ title: 'Sơ đồ nội viện', headerShown: !isDesktop }} />
      </Stack>
    </DesktopShell>
  );
}
