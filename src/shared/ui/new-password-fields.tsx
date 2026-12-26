import { useRef } from 'react';
import type { TextInputInstance } from 'react-native';

import type { NewPasswordFieldError } from '@/core/domain/profile-rules';
import { NEW_PASSWORD_ERROR } from '@/shared/i18n/vi';
import { TextField } from '@/shared/ui/text-field';

export interface NewPassword {
  password: string;
  confirmPassword: string;
}

/** "New password" + "type it again", used after forgetting a password and when changing it. */
export function NewPasswordFields({
  value,
  onChange,
  errors,
  onSubmit,
}: {
  value: NewPassword;
  onChange: (next: NewPassword) => void;
  errors: Partial<Record<keyof NewPassword, NewPasswordFieldError>>;
  onSubmit: () => void;
}) {
  const confirmRef = useRef<TextInputInstance>(null);
  return (
    <>
      <TextField
        label="Mật khẩu mới"
        icon="lock-closed-outline"
        placeholder="Tạo mật khẩu mới"
        password
        value={value.password}
        onChangeText={(password) => onChange({ ...value, password })}
        autoComplete="new-password"
        maxLength={128}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => confirmRef.current?.focus()}
        hint="Tối thiểu 12 ký tự."
        error={errors.password && NEW_PASSWORD_ERROR[errors.password]}
      />
      <TextField
        ref={confirmRef}
        label="Nhập lại mật khẩu mới"
        icon="key-outline"
        placeholder="Nhập lại mật khẩu mới"
        password
        value={value.confirmPassword}
        onChangeText={(confirmPassword) => onChange({ ...value, confirmPassword })}
        autoComplete="new-password"
        maxLength={128}
        returnKeyType="done"
        onSubmitEditing={onSubmit}
        error={errors.confirmPassword && NEW_PASSWORD_ERROR[errors.confirmPassword]}
      />
    </>
  );
}
