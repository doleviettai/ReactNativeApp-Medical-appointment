import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { changePassword } from '@/core/data/auth-repository';
import { validateNewPassword } from '@/core/domain/profile-rules';
import { useMutation } from '@/shared/hooks/use-mutation';
import { ERROR_MESSAGE, NEW_PASSWORD_ERROR } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { NewPasswordFields } from '@/shared/ui/new-password-fields';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const EMPTY = { currentPassword: '', password: '', confirmPassword: '' };

export function ChangePasswordCard() {
  const { user } = useSession();
  const toast = useToast();
  const { run, busy } = useMutation(changePassword);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState('');
  if (!user) return null;

  const errors = touched ? validateNewPassword(form) : {};

  function show(next: boolean) {
    setForm(EMPTY);
    setTouched(false);
    setError('');
    setOpen(next);
  }

  async function save() {
    if (!user) return;
    setTouched(true);
    setError('');
    if (Object.keys(validateNewPassword(form)).length) return;
    const result = await run(user, form.currentPassword, form.password);
    if (!result.ok) {
      setError(result.code === 'INVALID_CREDENTIALS' ? 'Mật khẩu hiện tại chưa đúng.' : ERROR_MESSAGE[result.code].description);
      return;
    }
    show(false);
    toast({ tone: 'success', title: 'Đã đổi mật khẩu.', description: 'Các thiết bị khác sẽ cần đăng nhập lại.' });
  }

  return (
    <Card style={styles.gap}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <ThemedText type="heading">Mật khẩu</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Mật khẩu bạn dùng để đăng nhập.
          </ThemedText>
        </View>
        {open ? null : <Button title="Đổi mật khẩu" variant="secondary" size="sm" icon="key-outline" onPress={() => show(true)} />}
      </View>
      {open ? (
        <>
          {error ? (
            <Notice tone="danger" title="Chưa đổi được mật khẩu">
              {error}
            </Notice>
          ) : null}
          <TextField
            label="Mật khẩu hiện tại"
            icon="lock-open-outline"
            placeholder="Nhập mật khẩu đang dùng"
            password
            value={form.currentPassword}
            onChangeText={(currentPassword) => setForm({ ...form, currentPassword })}
            autoComplete="current-password"
            maxLength={128}
            error={errors.currentPassword && NEW_PASSWORD_ERROR[errors.currentPassword]}
          />
          <NewPasswordFields value={form} onChange={(next) => setForm({ ...form, ...next })} errors={errors} onSubmit={save} />
          <View style={styles.actions}>
            <Button title="Bỏ qua" variant="secondary" onPress={() => show(false)} disabled={busy} style={styles.flex} />
            <Button title="Lưu mật khẩu" icon="checkmark" onPress={save} loading={busy} style={styles.flex} />
          </View>
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  flex: { flex: 1, gap: 2 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  actions: { flexDirection: 'row', gap: Spacing.two },
});
