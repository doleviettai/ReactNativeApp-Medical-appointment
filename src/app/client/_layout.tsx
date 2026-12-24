import { Stack } from 'expo-router';

import { TextScaleProvider } from '@/shared/theme/text-scale';

/**
 * Patient portal (web: /client, guarded by role "patient" in the root layout).
 * Text starts one size larger than the staff portals; patients can change it in "Tài khoản".
 */
export default function ClientLayout() {
  return (
    <TextScaleProvider initial={1.15}>
      <Stack screenOptions={{ headerBackTitle: 'Quay lại', headerTitleStyle: { fontSize: 19, fontWeight: '700' } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="doctors" options={{ title: 'Danh sách bác sĩ' }} />
        <Stack.Screen name="specialties" options={{ title: 'Các chuyên khoa' }} />
        <Stack.Screen name="doctor/[id]" options={{ title: 'Thông tin bác sĩ' }} />
      </Stack>
    </TextScaleProvider>
  );
}
