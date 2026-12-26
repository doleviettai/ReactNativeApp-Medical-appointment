import { Stack } from 'expo-router';

import { AuthEmailProvider } from '@/features/auth/hooks/use-auth-email';

export default function AuthLayout() {
  return (
    <AuthEmailProvider>
      <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
    </AuthEmailProvider>
  );
}
