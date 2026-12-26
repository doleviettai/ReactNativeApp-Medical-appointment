import { Tabs } from 'expo-router';

import { NotificationBell } from '@/features/notifications/ui/notification-bell';
import { useTabBarOptions } from '@/shared/hooks/use-tab-bar-options';
import { Icon, type IconName } from '@/shared/ui/icon';

/**
 * Four plain tabs replace the web top navigation. The doctor list (/client/doctors) is a stack
 * screen opened from the home screen, so it has a normal back button.
 */
const TABS: { name: string; title: string; icon: IconName; active: IconName; header: string }[] = [
  { name: 'index', title: 'Trang chủ', icon: 'home-outline', active: 'home', header: 'ClinicCare' },
  { name: 'booking', title: 'Đặt lịch', icon: 'add-circle-outline', active: 'add-circle', header: 'Đặt lịch khám' },
  { name: 'appointments', title: 'Lịch hẹn', icon: 'calendar-outline', active: 'calendar', header: 'Lịch hẹn của tôi' },
  { name: 'profile', title: 'Tài khoản', icon: 'person-circle-outline', active: 'person-circle', header: 'Tài khoản của tôi' },
];

export default function ClientTabs() {
  const options = useTabBarOptions();
  return (
    <Tabs screenOptions={{ ...options, headerRight: () => <NotificationBell href="/client/notifications" /> }}>
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            headerTitle: t.header,
            tabBarIcon: ({ color, focused }) => <Icon name={focused ? t.active : t.icon} size={26} rawColor={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}
