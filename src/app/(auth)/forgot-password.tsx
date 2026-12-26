import { useLocalSearchParams } from 'expo-router';

import { ForgotPassword } from '@/features/auth/ui/forgot-password';

/** Also the target of the link in the reset email: `?code=…` when it is valid, `?error_code=…` when not. */
export default function ForgotPasswordScreen() {
  const { code, error_code: failed } = useLocalSearchParams<{ code?: string; error_code?: string }>();
  return <ForgotPassword key={code ?? failed ?? 'start'} linkCode={code} linkFailed={!!failed} />;
}
