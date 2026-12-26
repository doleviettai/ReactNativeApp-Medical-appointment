import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { DEMO_ACCOUNTS } from '@/core/data/mock-db';
import { isEmail } from '@/core/domain/profile-rules';
import { errorCode } from '@/core/errors';
import { useSession } from '@/shared/session/session';
import { AuthLayout } from '@/features/auth/ui/auth-layout';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

export default function LoginScreen() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');

  async function submit() {
    const nextEmailError = !isEmail(email) ? 'Nhập địa chỉ email hợp lệ.' : '';
    const nextPasswordError = !password ? 'Vui lòng nhập mật khẩu.' : '';
    setEmailError(nextEmailError);
    setPasswordError(nextPasswordError);
    if (nextEmailError || nextPasswordError) {
      setError('');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await signIn(email, password);
      // The root layout's protected routes redirect to the portal matching the role.
    } catch (err) {
      setError(ERROR_MESSAGE[errorCode(err)].description);
      setSubmitting(false);
    }
  }

  function fill(account: { email: string; password: string }) {
    setEmail(account.email);
    setPassword(account.password);
    setError('');
    setEmailError('');
    setPasswordError('');
  }

  return (
    <AuthLayout mode="login" title="Chào mừng trở lại" description="Đăng nhập để tiếp tục chăm sóc sức khỏe của bạn.">
      <View style={styles.form}>
        {error ? <Notice tone="danger" title="Đăng nhập không thành công">{error}</Notice> : null}
        <TextField
          label="Địa chỉ email"
          icon="mail-outline"
          placeholder="ban@email.com"
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            if (emailError) setEmailError('');
          }}
          error={emailError}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          returnKeyType="next"
          maxLength={254}
        />
        <TextField
          label="Mật khẩu"
          icon="lock-closed-outline"
          placeholder="Nhập mật khẩu của bạn"
          password
          value={password}
          onChangeText={(v) => {
            setPassword(v);
            if (passwordError) setPasswordError('');
          }}
          error={passwordError}
          autoComplete="current-password"
          returnKeyType="go"
          onSubmitEditing={submit}
          maxLength={128}
        />
        <Button title="Đăng nhập" size="lg" icon="log-in-outline" loading={submitting} onPress={submit} fullWidth />
      </View>

      <Notice tone="info" title="Tài khoản dùng thử (dữ liệu giả lập)">
        <ThemedText type="small">Mật khẩu: {DEMO_ACCOUNTS.patient.password}</ThemedText>
        <View style={styles.demo}>
          <Button title="Bệnh nhân" size="sm" variant="secondary" icon="person-outline" onPress={() => fill(DEMO_ACCOUNTS.patient)} />
          <Button title="Bác sĩ" size="sm" variant="secondary" icon="medkit-outline" onPress={() => fill(DEMO_ACCOUNTS.doctor)} />
          <Button title="Quản trị" size="sm" variant="secondary" icon="shield-checkmark-outline" onPress={() => fill(DEMO_ACCOUNTS.admin)} />
        </View>
      </Notice>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
  demo: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.two, flexWrap: 'wrap' },
});
