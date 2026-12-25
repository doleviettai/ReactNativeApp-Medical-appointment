import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { Fonts, MinTouchTarget, Radius, Spacing } from '@/shared/theme/theme';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export type TextFieldProps = TextInputProps & {
  label?: string;
  required?: boolean;
  hint?: string;
  error?: string;
  icon?: IconName;
  /** Adds a show/hide toggle (replaces the web eye button). */
  password?: boolean;
};

/** Label + input + hint/error with clear focus border and >= 44pt touch height. */
export function TextField({
  label,
  required,
  hint,
  error,
  icon,
  password,
  multiline,
  style,
  editable = true,
  ...rest
}: TextFieldProps) {
  const theme = useTheme();
  const { scale } = useTextScale();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const borderColor = error ? theme.danger : focused ? theme.primary : theme.border;

  return (
    <View style={styles.field}>
      {label ? (
        <ThemedText type="label" themeColor="textSecondary">
          {label}
          {required ? (
            <ThemedText type="label" themeColor="danger">
              {' '}
              *
            </ThemedText>
          ) : null}
        </ThemedText>
      ) : null}
      <View
        style={[
          styles.box,
          multiline && styles.multiline,
          {
            borderColor,
            borderWidth: focused || error ? 1.5 : 1,
            backgroundColor: editable ? theme.surface : theme.surfaceSubtle,
          },
        ]}>
        {icon ? <Icon name={icon} size={18} color={focused ? 'primary' : 'textTertiary'} /> : null}
        <TextInput
          accessibilityLabel={label ?? rest.placeholder}
          {...rest}
          editable={editable}
          multiline={multiline}
          secureTextEntry={password ? hidden : undefined}
          placeholderTextColor={theme.textTertiary}
          textAlignVertical={multiline ? 'top' : 'center'}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          style={[styles.input, { color: theme.text, fontSize: 15 * scale }, multiline && styles.multilineInput, style]}
        />
        {password ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Hiện mật khẩu' : 'Ẩn mật khẩu'}
            onPress={() => setHidden((h) => !h)}
            hitSlop={10}
            style={styles.eyeBtn}>
            <Icon name={hidden ? 'eye-outline' : 'eye-off-outline'} size={18} color="textTertiary" />
          </Pressable>
        ) : null}
      </View>
      {error || hint ? (
        <ThemedText type="small" themeColor={error ? 'danger' : 'textTertiary'} accessibilityLiveRegion="polite">
          {error || hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: Spacing.xs + 2 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    paddingHorizontal: Spacing.md,
    minHeight: MinTouchTarget + 4,
  },
  multiline: { alignItems: 'flex-start', paddingVertical: Spacing.sm },
  input: { flex: 1, fontSize: 15, fontFamily: Fonts.sans, paddingVertical: Spacing.sm },
  multilineInput: { minHeight: 88 },
  eyeBtn: { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
});
