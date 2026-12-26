import { Tabs } from 'expo-router';

import { useSession } from '@/shared/session/session';
import { needsConfirmation } from '@/core/domain/payment-rules';
import { useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { NotificationBell } from '@/features/notifications/ui/notification-bell';
import { useTabBarOptions } from '@/shared/hooks/use-tab-bar-options';
import { Icon } from '@/shared/ui/icon';

/** Bottom tabs replace the web DoctorShell sidebar. */
export default function DoctorTabs() {
  const options = useTabBarOptions();
  const { user } = useSession();
  const { data } = useDoctorWorkspace(user?.id);
  const pending = data?.appointments.filter(needsConfirmation).length ?? 0;

  return (
    <Tabs screenOptions={{ ...options, headerRight: () => <NotificationBell href="/doctor/notifications" /> }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Tổng quan',
          headerTitle: 'Không gian bác sĩ',
          tabBarIcon: ({ color, size }) => <Icon name="grid-outline" size={size} rawColor={color} />,
        }}
      />
      <Tabs.Screen
        name="appointments"
        options={{
          title: 'Lịch hẹn',
          headerTitle: 'Lịch hẹn của tôi',
          tabBarBadge: pending > 0 ? pending : undefined,
          tabBarIcon: ({ color, size }) => <Icon name="calendar-outline" size={size} rawColor={color} />,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Lịch làm',
          headerTitle: 'Lịch làm việc',
          tabBarIcon: ({ color, size }) => <Icon name="time-outline" size={size} rawColor={color} />,
        }}
      />
      <Tabs.Screen
        name="patients"
        options={{
          title: 'Bệnh nhân',
          headerTitle: 'Bệnh nhân của tôi',
          tabBarIcon: ({ color, size }) => <Icon name="people-outline" size={size} rawColor={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Hồ sơ',
          headerTitle: 'Hồ sơ bác sĩ',
          tabBarIcon: ({ color, size }) => <Icon name="person-circle-outline" size={size} rawColor={color} />,
        }}
      />
    </Tabs>
  );
}
