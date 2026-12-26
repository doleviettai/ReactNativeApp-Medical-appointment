import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { normalizePhone, validateRegister, type RegisterInput } from '@/core/domain/profile-rules';
import { errorCode, type AppErrorCode } from '@/core/errors';
import { useAuthEmail } from '@/features/auth/hooks/use-auth-email';
import { confirmedUrl } from '@/features/auth/hooks/use-confirmation-email';
import { AuthError } from '@/features/auth/ui/auth-error';
import { AuthLayout } from '@/features/auth/ui/auth-layout';
import { ConfirmEmail } from '@/features/auth/ui/confirm-email';
import { REGISTER_FIELD_ERROR } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/checkbox';
import { TextField } from '@/shared/ui/text-field';

const EMPTY = { fullName: '', phone: '', password: '', confirmPassword: '', agree: false };

export default function RegisterScreen() {
  const { register } = useSession();
  const { email, setEmail } = useAuthEmail();
  const [draft, setDraft] = useState(EMPTY);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AppErrorCode | null>(null);
  const nameRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  const form: RegisterInput = { ...draft, email };
  const errors = touched ? validateRegister(form) : {};
  const msg = (key: keyof RegisterInput) => (errors[key] ? REGISTER_FIELD_ERROR[errors[key]] : undefined);
  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => setDraft((d) => ({ ...d, [key]: value }));

  async function submit() {
    setTouched(true);
    setError(null);
    const found = validateRegister(form);
    if (Object.keys(found).length) {
      // The form is longer than a phone screen: bring the first field to fix into view.
      const first = found.fullName ? nameRef : found.phone ? phoneRef : found.email ? emailRef : found.password ? passwordRef : found.confirmPassword ? confirmRef : null;
      first?.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      await register({ fullName: form.fullName, phone: form.phone, email, password: form.password, confirmedUrl: confirmedUrl() });
      // Signed in: the root layout opens the patient portal.
    } catch (err) {
      setError(errorCode(err));
      setSubmitting(false);
    }
  }

  if (error === 'EMAIL_CONFIRMATION_SENT') {
    return (
      <ConfirmEmail
        email={email}
        justSent
        onLogin={() => router.replace('/login')}
        onChangeEmail={() => {
          setError(null);
          setTouched(false);
          setEmail('');
        }}
      />
    );
  }

  return (
    <AuthLayout mode="register" title="Bắt đầu cùng ClinicCare" description="Tạo tài khoản để đặt lịch và theo dõi việc khám của bạn.">
      <View style={styles.form}>
        <AuthError code={error} />
        {error === 'EMAIL_TAKEN' ? (
          <Button title="Đăng nhập bằng email này" variant="secondary" icon="log-in-outline" onPress={() => router.replace('/login')} fullWidth />
        ) : null}
        <TextField
          ref={nameRef}
          label="Họ và tên"
          icon="person-outline"
          placeholder="Nguyễn Minh Anh"
          value={form.fullName}
          onChangeText={(v) => set('fullName', v)}
          autoComplete="name"
          autoCapitalize="words"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => phoneRef.current?.focus()}
          maxLength={100}
          error={msg('fullName')}
        />
        <TextField
          ref={phoneRef}
          label="Số điện thoại"
          icon="call-outline"
          placeholder="0912345678"
          value={form.phone}
          onChangeText={(v) => set('phone', normalizePhone(v))}
          keyboardType="phone-pad"
          autoComplete="tel"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => emailRef.current?.focus()}
          error={msg('phone')}
        />
        <TextField
          ref={emailRef}
          label="Địa chỉ email"
          icon="mail-outline"
          placeholder="ban@email.com"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          maxLength={254}
          error={msg('email')}
        />
        <TextField
          ref={passwordRef}
          label="Mật khẩu"
          icon="lock-closed-outline"
          placeholder="Tạo mật khẩu của bạn"
          password
          value={form.password}
          onChangeText={(v) => set('password', v)}
          autoComplete="new-password"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => confirmRef.current?.focus()}
          maxLength={128}
          hint="Tối thiểu 12 ký tự."
          error={msg('password')}
        />
        <TextField
          ref={confirmRef}
          label="Nhập lại mật khẩu"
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
