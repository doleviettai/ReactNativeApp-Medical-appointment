import { Tabs } from 'expo-router';

import { needsConfirmation } from '@/core/domain/payment-rules';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { refundsToPay, transfersToCheck } from '@/features/billing/model/billing';
import { NotificationBell } from '@/features/notifications/ui/notification-bell';
import { useTabBarOptions } from '@/shared/hooks/use-tab-bar-options';
import { Icon, type IconName } from '@/shared/ui/icon';

const TABS: { name: string; title: string; header: string; icon: IconName }[] = [
  { name: 'index', title: 'Tổng quan', header: 'Quản trị ClinicCare', icon: 'grid-outline' },
  { name: 'appointments', title: 'Lịch hẹn', header: 'Quản lý lịch hẹn', icon: 'calendar-outline' },
  { name: 'doctors', title: 'Bác sĩ', header: 'Quản lý bác sĩ', icon: 'medkit-outline' },
  { name: 'patients', title: 'Bệnh nhân', header: 'Quản lý bệnh nhân', icon: 'people-outline' },
  { name: 'more', title: 'Quản lý', header: 'Quản lý hệ thống', icon: 'menu-outline' },
];

/**
 * Bottom tabs replace the web admin sidebar (modules/admin/layout/nav.ts). The four most used
 * sections are tabs; Khung giờ, Chuyên khoa, Tài khoản, Báo cáo and Hồ sơ live under "Quản lý".
 */
export default function AdminTabs() {
  const options = useTabBarOptions();
  const { data } = useAdminSnapshot();
  const pending = data?.appointments.filter(needsConfirmation).length ?? 0;
  const money = data ? transfersToCheck(data).length + refundsToPay(data).length : 0;
  const badge: Record<string, number> = { appointments: pending, more: money };
  return (
    <Tabs screenOptions={{ ...options, headerRight: () => <NotificationBell href="/admin/notifications" /> }}>
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            headerTitle: t.header,
            tabBarBadge: badge[t.name] || undefined,
            tabBarIcon: ({ color, size }) => <Icon name={t.icon} size={size} rawColor={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}
