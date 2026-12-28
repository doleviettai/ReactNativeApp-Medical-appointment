import { router, Stack, type Href } from 'expo-router';
import { useEffect } from 'react';

import { useReminderNotificationSync } from '@/features/medications/hooks/use-reminder-notifications';
import { useUnreadCount } from '@/features/notifications/hooks/use-notifications';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { subscribeNotificationTaps } from '@/shared/platform/local-notifications';
import { TextScaleProvider } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';
import { DesktopShell, type SidebarNavItem } from '@/shared/ui/desktop-shell';

const CLIENT_SIDEBAR_ITEMS: SidebarNavItem[] = [
  { href: '/client', match: '/client', exact: true, label: 'Trang chủ', icon: 'home-outline' },
  { href: '/client/ai-assistant', match: '/client/ai-assistant', label: 'Trợ lý AI', icon: 'chatbubble-ellipses-outline' },
  { href: '/client/booking', match: '/client/booking', label: 'Đặt lịch khám', icon: 'add-circle-outline' },
  { href: '/client/appointments', match: '/client/appointments', label: 'Lịch hẹn của tôi', icon: 'calendar-outline' },
  { href: '/client/doctors', match: '/client/doctors', label: 'Đội ngũ bác sĩ', icon: 'people-outline' },
  { href: '/client/specialties', match: '/client/specialties', label: 'Chuyên khoa', icon: 'layers-outline' },
  { href: '/client/medications', match: '/client/medications', label: 'Đơn thuốc & Nhắc lịch', icon: 'medkit-outline' },
  { href: '/client/payments', match: '/client/payments', label: 'Thanh toán', icon: 'card-outline' },
  { href: '/client/notifications', match: '/client/notifications', label: 'Thông báo', icon: 'notifications-outline' },
  { href: '/client/branches', match: '/client/branches', label: 'Chi nhánh & Bản đồ', icon: 'map-outline' },
  { href: '/client/indoor-nav', match: '/client/indoor-nav', label: 'Tìm phòng nội viện', icon: 'compass-outline' },
  { href: '/client/profile', match: '/client/profile', label: 'Tài khoản', icon: 'person-circle-outline' },
];

/**
 * Patient portal (web: /client, guarded by role "patient" in the root layout).
 * - Mobile / Tablet / Native App: native Stack + Bottom Tabs.
 * - Desktop Web (>= 1024px): persistent left Sidebar via DesktopShell.
 */
export default function ClientLayout() {
  const theme = useTheme();
  const { isDesktop } = useResponsiveLayout();
  const unread = useUnreadCount();
  useReminderNotificationSync();
  useEffect(() => subscribeNotificationTaps((path) => router.push(path as Href)), []);
  const items = CLIENT_SIDEBAR_ITEMS.map((item) => (item.match === '/client/notifications' ? { ...item, badge: unread } : item));
  return (
    <TextScaleProvider initial={1.15}>
      <DesktopShell portalLabel="Cổng Bệnh nhân" items={items}>
        <Stack
          screenOptions={{
            headerBackTitle: 'Quay lại',
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.surface },
            headerTintColor: theme.text,
            headerTitleStyle: { fontSize: 18, fontWeight: '700' },
            contentStyle: { backgroundColor: theme.background },
          }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="ai-assistant" options={{ title: 'Trợ lý AI', headerShown: !isDesktop }} />
          <Stack.Screen name="notifications" options={{ title: 'Thông báo', headerShown: !isDesktop }} />
          <Stack.Screen name="reschedule" options={{ title: 'Đổi giờ khám' }} />
          <Stack.Screen name="payments" options={{ title: 'Thanh toán', headerShown: !isDesktop }} />
          <Stack.Screen name="payment" options={{ title: 'Chuyển khoản' }} />
          <Stack.Screen name="services" options={{ title: 'Dịch vụ bác sĩ đề nghị' }} />
          <Stack.Screen name="doctors" options={{ title: 'Đội ngũ bác sĩ', headerShown: !isDesktop }} />
          <Stack.Screen name="specialties" options={{ title: 'Chuyên khoa', headerShown: !isDesktop }} />
          <Stack.Screen name="doctor/[id]" options={{ title: 'Thông tin bác sĩ' }} />
          <Stack.Screen name="branches" options={{ title: 'Chi nhánh & Chỉ đường', headerShown: !isDesktop }} />
          <Stack.Screen name="indoor-nav" options={{ title: 'Tìm phòng & Chỉ đường nội viện', headerShown: !isDesktop }} />
          <Stack.Screen name="navigate" options={{ title: 'Dẫn đường đến phòng khám' }} />
          <Stack.Screen name="medications" options={{ title: 'Đơn thuốc & Nhắc uống thuốc', headerShown: !isDesktop }} />
        </Stack>
      </DesktopShell>
    </TextScaleProvider>
  );
}
