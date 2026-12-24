import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { validateRegister, type RegisterInput } from '@/core/domain/profile-rules';
import { errorCode } from '@/core/errors';
import { useSession } from '@/shared/session/session';
import { AuthLayout } from '@/features/auth/ui/auth-layout';
import { ERROR_MESSAGE, REGISTER_FIELD_ERROR } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/checkbox';
import { Notice } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/text-field';

const EMPTY: RegisterInput = { fullName: '', phone: '', email: '', password: '', confirmPassword: '', agree: false };

export default function RegisterScreen() {
  const { register } = useSession();
  const [form, setForm] = useState<RegisterInput>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const errors = touched ? validateRegister(form) : {};
  const msg = (key: keyof RegisterInput) => (errors[key] ? REGISTER_FIELD_ERROR[errors[key]] : undefined);
  const set = <K extends keyof RegisterInput>(key: K, value: RegisterInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function submit() {
    setTouched(true);
    if (Object.keys(validateRegister(form)).length) return;
    setSubmitting(true);
    setError('');
    try {
      await register({ fullName: form.fullName, phone: form.phone, email: form.email, password: form.password });
    } catch (err) {
      setError(ERROR_MESSAGE[errorCode(err)].description);
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout mode="register" title="Bắt đầu cùng ClinicCare" description="Tạo tài khoản, đặt lịch khám theo cách của bạn.">
      <View style={styles.form}>
        {error ? <Notice tone="danger" title="Chưa thể tạo tài khoản">{error}</Notice> : null}
        <TextField
          label="Họ và tên"
          icon="person-outline"
          placeholder="Nguyễn Minh Anh"
          value={form.fullName}
          onChangeText={(v) => set('fullName', v)}
          autoComplete="name"
          maxLength={100}
          error={msg('fullName')}
        />
        <TextField
          label="Số điện thoại"
          icon="call-outline"
          placeholder="0912345678"
          value={form.phone}
          onChangeText={(v) => set('phone', v.replace(/\D/g, '').slice(0, 10))}
          keyboardType="phone-pad"
          autoComplete="tel"
          error={msg('phone')}
        />
        <TextField
          label="Địa chỉ email"
          icon="mail-outline"
          placeholder="ban@email.com"
          value={form.email}
          onChangeText={(v) => set('email', v)}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          maxLength={254}
          error={msg('email')}
        />
        <TextField
          label="Mật khẩu"
          icon="lock-closed-outline"
          placeholder="Tạo mật khẩu của bạn"
          password
          value={form.password}
          onChangeText={(v) => set('password', v)}
          autoComplete="new-password"
          maxLength={128}
          hint="Tối thiểu 12 ký tự."
          error={msg('password')}
        />
        <TextField
          label="Xác nhận mật khẩu"
          icon="key-outline"
          placeholder="Nhập lại mật khẩu"
          password
          value={form.confirmPassword}
          onChangeText={(v) => set('confirmPassword', v)}
          autoComplete="new-password"
          maxLength={128}
          returnKeyType="done"
          onSubmitEditing={submit}
          error={msg('confirmPassword')}
        />
        <Checkbox
          label="Tôi đồng ý sử dụng thông tin để đặt lịch và chăm sóc sức khỏe."
          checked={form.agree}
          onChange={(v) => set('agree', v)}
          error={msg('agree')}
        />
        <Button title="Tạo tài khoản" size="lg" icon="person-add-outline" loading={submitting} onPress={submit} fullWidth />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
});
