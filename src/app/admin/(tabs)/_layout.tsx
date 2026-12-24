import { Tabs } from 'expo-router';

import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { useTabBarOptions } from '@/shared/hooks/use-tab-bar-options';
import { Icon, type IconName } from '@/shared/ui/icon';

const TABS: { name: string; title: string; header: string; icon: IconName }[] = [
  { name: 'index', title: 'Tổng quan', header: 'Quản trị ClinicCare', icon: 'grid-outline' },
  { name: 'appointments', title: 'Lịch hẹn', header: 'Lịch hẹn', icon: 'calendar-outline' },
  { name: 'doctors', title: 'Bác sĩ', header: 'Bác sĩ', icon: 'medkit-outline' },
  { name: 'patients', title: 'Bệnh nhân', header: 'Bệnh nhân', icon: 'people-outline' },
  { name: 'more', title: 'Quản lý', header: 'Quản lý hệ thống', icon: 'menu-outline' },
];

/**
 * Bottom tabs replace the web admin sidebar (modules/admin/layout/nav.ts). The four most used
 * sections are tabs; Khung giờ, Chuyên khoa, Tài khoản, Báo cáo and Hồ sơ live under "Quản lý".
 */
export default function AdminTabs() {
  const options = useTabBarOptions();
  const { data } = useAdminSnapshot();
  const pending = data?.appointments.filter((v) => v.appointment.status === 'pending').length ?? 0;
  return (
    <Tabs screenOptions={options}>
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            headerTitle: t.header,
            tabBarBadge: t.name === 'appointments' && pending > 0 ? pending : undefined,
            tabBarIcon: ({ color, size }) => <Icon name={t.icon} size={size} rawColor={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}
