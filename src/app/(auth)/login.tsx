import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { DEMO_ACCOUNTS } from '@/core/data/mock-db';
import { isRemote } from '@/core/data/remote';
import { isEmail } from '@/core/domain/profile-rules';
import { errorCode, type AppErrorCode } from '@/core/errors';
import { useAuthEmail } from '@/features/auth/hooks/use-auth-email';
import { AuthError } from '@/features/auth/ui/auth-error';
import { AuthLayout } from '@/features/auth/ui/auth-layout';
import { ConfirmEmail } from '@/features/auth/ui/confirm-email';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

/** Also the target of the link in the confirmation email: `?confirmed=1`, plus `error_code` when the link failed. */
export default function LoginScreen() {
  const { signIn } = useSession();
  const { confirmed, error_code: linkFailed } = useLocalSearchParams<{ confirmed?: string; error_code?: string }>();
  const { email, setEmail } = useAuthEmail();
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AppErrorCode | null>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  async function submit() {
    setTouched(true);
    setError(null);
    if (!isEmail(email)) return emailRef.current?.focus();
    if (!password) return passwordRef.current?.focus();
    setSubmitting(true);
    try {
      await signIn(email, password);
      // The root layout's protected routes redirect to the portal matching the role.
    } catch (err) {
      setError(errorCode(err));
      setSubmitting(false);
    }
  }

  function fill(account: { email: string; password: string }) {
    setEmail(account.email);
    setPassword(account.password);
    setError(null);
  }

  if (error === 'EMAIL_NOT_CONFIRMED') {
    return (
      <ConfirmEmail
        email={email}
        justSent={false}
        onLogin={() => setError(null)}
        onChangeEmail={() => {
          setError(null);
          setTouched(false);
          setEmail('');
          setPassword('');
        }}
      />
    );
  }

  return (
    <AuthLayout mode="login" title="Chào mừng trở lại" description="Đăng nhập để tiếp tục chăm sóc sức khỏe của bạn.">
      <View style={styles.form}>
        <AuthError code={error} />
        {error || !confirmed ? null : linkFailed ? (
          <Notice tone="warning" title="Liên kết đã dùng hoặc hết hạn">
            Hãy thử đăng nhập. Nếu email chưa được xác nhận, bạn sẽ nhận được email mới.
          </Notice>
        ) : (
          <Notice tone="success" title="Đã xác nhận email">
            Mời bạn đăng nhập để bắt đầu đặt lịch khám.
          </Notice>
        )}
        <TextField
          ref={emailRef}
          label="Địa chỉ email"
          icon="mail-outline"
          placeholder="ban@email.com"
          value={email}
          onChangeText={setEmail}
          error={touched && !isEmail(email) ? 'Nhập địa chỉ email hợp lệ.' : ''}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          maxLength={254}
        />
        <TextField
          ref={passwordRef}
          label="Mật khẩu"
          icon="lock-closed-outline"
          placeholder="Nhập mật khẩu của bạn"
          password
          value={password}
          onChangeText={setPassword}
          error={touched && !password ? 'Nhập mật khẩu.' : ''}
          autoComplete="current-password"
          returnKeyType="go"
          onSubmitEditing={submit}
          maxLength={128}
        />
        <Button title="Đăng nhập" size="lg" icon="log-in-outline" loading={submitting} onPress={submit} fullWidth />
        <Button title="Quên mật khẩu?" variant="ghost" onPress={() => router.push('/forgot-password')} fullWidth />
      </View>

      {isRemote() ? null : (
        <Notice tone="info" title="Tài khoản dùng thử (dữ liệu giả lập)">
          <ThemedText type="small">Mật khẩu: {DEMO_ACCOUNTS.patient.password}</ThemedText>
          <View style={styles.demo}>
            <Button title="Bệnh nhân" size="sm" variant="secondary" icon="person-outline" onPress={() => fill(DEMO_ACCOUNTS.patient)} />
            <Button title="Bác sĩ" size="sm" variant="secondary" icon="medkit-outline" onPress={() => fill(DEMO_ACCOUNTS.doctor)} />
            <Button title="Quản trị" size="sm" variant="secondary" icon="shield-checkmark-outline" onPress={() => fill(DEMO_ACCOUNTS.admin)} />
          </View>
        </Notice>
      )}
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
  demo: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.two, flexWrap: 'wrap' },
});
