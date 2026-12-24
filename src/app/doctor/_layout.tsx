import { Stack } from 'expo-router';

/** Doctor portal (web: /doctor, guarded by role "doctor" in the root layout). */
export default function DoctorLayout() {
  return (
    <Stack screenOptions={{ headerBackTitle: 'Quay lại' }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="appointment/[id]" options={{ title: 'Chi tiết lịch hẹn' }} />
      <Stack.Screen name="patient/[id]" options={{ title: 'Hồ sơ bệnh nhân' }} />
      <Stack.Screen name="reschedule" options={{ title: 'Đổi lịch hẹn' }} />
      <Stack.Screen name="slot-generator" options={{ title: 'Tạo khung giờ' }} />
      <Stack.Screen name="professional-form" options={{ title: 'Thông tin chuyên môn' }} />
      <Stack.Screen name="reports" options={{ title: 'Báo cáo' }} />
      <Stack.Screen name="activity" options={{ title: 'Nhật ký hoạt động' }} />
    </Stack>
  );
}
