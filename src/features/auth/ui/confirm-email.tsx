import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';

import { useConfirmationEmail } from '../hooks/use-confirmation-email';
import { AuthError } from './auth-error';
import { AuthLayout } from './auth-layout';

/** The account exists but its email is not confirmed yet: after registering, or when signing in too early. */
export function ConfirmEmail({
  email,
  justSent,
  onLogin,
  onChangeEmail,
}: {
  email: string;
  justSent: boolean;
  onLogin: () => void;
  onChangeEmail: () => void;
}) {
  const address = email.trim();
  const { busy, sent, error, wait, send } = useConfirmationEmail(address, justSent);
  const action = sent ? 'Gửi lại email' : 'Gửi email xác nhận';

  return (
    <AuthLayout
      mode="recover"
      title={sent ? 'Kiểm tra email' : 'Email chưa được xác nhận'}
      description={
        sent
          ? `Đã gửi email đến ${address}. Mở email và bấm vào liên kết xác nhận, sau đó đăng nhập.`
          : `Tài khoản ${address} cần được xác nhận trước khi đăng nhập. Mở email đã nhận khi đăng ký và bấm vào liên kết, hoặc nhận email mới.`
      }>
      <View style={styles.form}>
        <AuthError code={error} />
        <Button title="Tôi đã xác nhận, đăng nhập" size="lg" icon="log-in-outline" onPress={onLogin} fullWidth />
        <Button
          title={wait ? `${action} (chờ ${wait} giây)` : action}
          variant="secondary"
          icon="mail-outline"
          loading={busy}
          disabled={wait > 0}
          onPress={() => void send()}
          fullWidth
        />
        <Notice>Không thấy email? Hãy xem cả mục Thư rác, hoặc kiểm tra lại địa chỉ email.</Notice>
        <Button title="Dùng email khác" variant="ghost" onPress={onChangeEmail} fullWidth />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
});
