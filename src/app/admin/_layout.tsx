import { Stack } from 'expo-router';

import { useTheme } from '@/shared/theme/use-theme';

/** Admin portal (web: /admin, guarded by role "admin" in the root layout). */
export default function AdminLayout() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerBackTitle: 'Quay lại',
        headerStyle: { backgroundColor: theme.surface },
        headerTintColor: theme.text,
        headerTitleStyle: { fontWeight: '700' },
      }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="appointment/[id]" options={{ title: 'Chi tiết lịch hẹn' }} />
      <Stack.Screen name="appointment-new" options={{ title: 'Tạo lịch hẹn' }} />
      <Stack.Screen name="reschedule" options={{ title: 'Đổi lịch hẹn' }} />
      <Stack.Screen name="doctor/[id]" options={{ title: 'Hồ sơ bác sĩ' }} />
      <Stack.Screen name="doctor-form" options={{ title: 'Bác sĩ' }} />
      <Stack.Screen name="patient/[id]" options={{ title: 'Hồ sơ bệnh nhân' }} />
      <Stack.Screen name="patient-form" options={{ title: 'Bệnh nhân' }} />
      <Stack.Screen name="slots" options={{ title: 'Khung giờ' }} />
      <Stack.Screen name="slot-generator" options={{ title: 'Tạo khung giờ hàng loạt' }} />
      <Stack.Screen name="specialties" options={{ title: 'Chuyên khoa' }} />
      <Stack.Screen name="specialty-form" options={{ title: 'Chuyên khoa' }} />
      <Stack.Screen name="accounts" options={{ title: 'Tài khoản và vai trò' }} />
      <Stack.Screen name="reports" options={{ title: 'Báo cáo' }} />
      <Stack.Screen name="profile" options={{ title: 'Hồ sơ cá nhân' }} />
    </Stack>
  );
}
