import { Stack } from 'expo-router';

import { needsConfirmation } from '@/core/domain/payment-rules';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { cashierTodo } from '@/features/billing/model/billing';
import { useUnreadCount } from '@/features/notifications/hooks/use-notifications';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { useTheme } from '@/shared/theme/use-theme';
import { DesktopShell, type SidebarNavItem } from '@/shared/ui/desktop-shell';

/**
 * Admin portal (web: /admin, guarded by role "admin" in the root layout).
 * - Mobile / Tablet / Native App: native Stack + Bottom Tabs.
 * - Desktop Web (>= 1024px): fixed left Sidebar via DesktopShell.
 */
export default function AdminLayout() {
  const theme = useTheme();
  const { isDesktop } = useResponsiveLayout();
  const unread = useUnreadCount();
  const { data } = useAdminSnapshot();
  const pending = data?.appointments.filter(needsConfirmation).length ?? 0;
  const money = data ? cashierTodo(data) : 0;

  const sidebarItems: SidebarNavItem[] = [
    { href: '/admin', match: '/admin', exact: true, label: 'Tổng quan', icon: 'grid-outline' },
    { href: '/admin/appointments', match: '/admin/appointments', label: 'Lịch hẹn', icon: 'calendar-outline', badge: pending },
    { href: '/admin/check-in', match: '/admin/check-in', label: 'Tiếp nhận bệnh nhân', icon: 'qr-code-outline' },
    { href: '/admin/cashier', match: '/admin/cashier', label: 'Thu ngân', icon: 'wallet-outline', badge: money },
    { href: '/admin/notifications', match: '/admin/notifications', label: 'Thông báo', icon: 'notifications-outline', badge: unread },
    { href: '/admin/doctors', match: '/admin/doctors', label: 'Bác sĩ', icon: 'medkit-outline' },
    { href: '/admin/patients', match: '/admin/patients', label: 'Bệnh nhân', icon: 'people-outline' },
    { href: '/admin/slots', match: '/admin/slots', label: 'Khung giờ', icon: 'time-outline' },
    { href: '/admin/doctor-absence', match: '/admin/doctor-absence', label: 'Bác sĩ nghỉ & Điều phối', icon: 'alert-circle-outline' },
    { href: '/admin/specialties', match: '/admin/specialties', label: 'Chuyên khoa', icon: 'layers-outline' },
    { href: '/admin/services', match: '/admin/services', label: 'Bảng giá dịch vụ', icon: 'pricetags-outline' },
    { href: '/admin/payment-settings', match: '/admin/payment-settings', label: 'Tài khoản nhận tiền', icon: 'card-outline' },
    { href: '/admin/branches', match: '/admin/branches', label: 'Vị trí phòng khám', icon: 'location-outline' },
    { href: '/admin/indoor-structure', match: '/admin/indoor-structure', label: 'Tòa nhà, tầng & phòng', icon: 'business-outline' },
    { href: '/admin/indoor-maps', match: '/admin/indoor-maps', label: 'Bản đồ nội viện 2D/3D', icon: 'map-outline' },
    { href: '/admin/accounts', match: '/admin/accounts', label: 'Tài khoản & Vai trò', icon: 'shield-checkmark-outline' },
    { href: '/admin/reports', match: '/admin/reports', label: 'Báo cáo', icon: 'bar-chart-outline' },
    { href: '/admin/no-show-analytics', match: '/admin/no-show-analytics', label: 'Phân tích No-Show', icon: 'analytics-outline' },
    { href: '/admin/profile', match: '/admin/profile', label: 'Hồ sơ cá nhân', icon: 'person-circle-outline' },
  ];

  return (
    <DesktopShell portalLabel="Quản trị Hệ thống" items={sidebarItems}>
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
        <Stack.Screen name="cashier" options={{ title: 'Thu ngân', headerShown: !isDesktop }} />
        <Stack.Screen name="services" options={{ title: 'Bảng giá dịch vụ', headerShown: !isDesktop }} />
        <Stack.Screen name="service-form" options={{ title: 'Dịch vụ' }} />
        <Stack.Screen name="payment-settings" options={{ title: 'Tài khoản nhận tiền', headerShown: !isDesktop }} />
        <Stack.Screen name="appointment/[id]" options={{ title: 'Chi tiết lịch hẹn' }} />
        <Stack.Screen name="appointment-new" options={{ title: 'Tạo lịch hẹn' }} />
        <Stack.Screen name="reschedule" options={{ title: 'Đổi lịch hẹn' }} />
        <Stack.Screen name="doctor/[id]" options={{ title: 'Hồ sơ bác sĩ' }} />
        <Stack.Screen name="doctor-form" options={{ title: 'Bác sĩ' }} />
        <Stack.Screen name="patient/[id]" options={{ title: 'Hồ sơ bệnh nhân' }} />
        <Stack.Screen name="patient-form" options={{ title: 'Bệnh nhân' }} />
        <Stack.Screen name="slots" options={{ title: 'Khung giờ', headerShown: !isDesktop }} />
        <Stack.Screen name="slot-generator" options={{ title: 'Tạo khung giờ hàng loạt' }} />
        <Stack.Screen name="doctor-absence" options={{ title: 'Bác sĩ nghỉ & Điều phối lịch', headerShown: !isDesktop }} />
        <Stack.Screen name="specialties" options={{ title: 'Chuyên khoa', headerShown: !isDesktop }} />
        <Stack.Screen name="specialty-form" options={{ title: 'Chuyên khoa' }} />
        <Stack.Screen name="branches" options={{ title: 'Vị trí phòng khám & Chi nhánh', headerShown: !isDesktop }} />
        <Stack.Screen name="indoor-structure" options={{ title: 'Tòa nhà, tầng & phòng', headerShown: !isDesktop }} />
        <Stack.Screen name="indoor-maps" options={{ title: 'Bản đồ nội viện (2D/3D)', headerShown: !isDesktop }} />
        <Stack.Screen name="accounts" options={{ title: 'Tài khoản & Vai trò', headerShown: !isDesktop }} />
        <Stack.Screen name="reports" options={{ title: 'Báo cáo', headerShown: !isDesktop }} />
        <Stack.Screen name="no-show-analytics" options={{ title: 'Phân tích No-Show & Rủi ro', headerShown: !isDesktop }} />
        <Stack.Screen name="profile" options={{ title: 'Hồ sơ cá nhân', headerShown: !isDesktop }} />
      </Stack>
    </DesktopShell>
  );
}
