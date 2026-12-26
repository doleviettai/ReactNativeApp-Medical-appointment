import { useState, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { Fonts, MinTouchTarget, Radius, Spacing, Typography } from '@/shared/theme/theme';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export type TextFieldProps = TextInputProps & {
  /** Lets the previous field move the keyboard here (`returnKeyType="next"`). */
  ref?: Ref<TextInputInstance>;
  label?: string;
  required?: boolean;
  hint?: string;
  error?: string;
  icon?: IconName;
  /** Adds a show/hide toggle (replaces the web eye button). */
  password?: boolean;
};

/** Label + input + hint/error with clear focus ring, 8px radius, and >= 44pt touch height. */
export function TextField({
  ref,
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
  const isWeb = Platform.OS === 'web';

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
            boxShadow:
              isWeb && focused
                ? `0 0 0 3px ${error ? theme.dangerSoft : theme.primarySoft}`
                : undefined,
          },
        ]}>
        {icon ? <Icon name={icon} size={18} color={error ? 'danger' : focused ? 'primary' : 'textTertiary'} /> : null}
        <TextInput
          ref={ref}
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
          style={[
            styles.input,
            { color: theme.text, fontSize: Typography.default.fontSize * scale },
            multiline && styles.multilineInput,
            style,
          ]}
        />
        {password ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Hiện mật khẩu' : 'Ẩn mật khẩu'}
            onPress={() => setHidden((h) => !h)}
            hitSlop={8}
            style={[styles.eyeBtn, isWeb && styles.pointer]}>
            <Icon name={hidden ? 'eye-outline' : 'eye-off-outline'} size={18} color="textTertiary" />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <View style={styles.errorRow} accessibilityLiveRegion="polite">
          <Icon name="alert-circle-outline" size={14} color="dangerText" />
          <ThemedText type="small" themeColor="dangerText" style={styles.flex}>
            {error}
          </ThemedText>
        </View>
      ) : hint ? (
        <ThemedText type="small" themeColor="textSecondary">
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

/** Standard design-system alias for TextField. */
export const Input = TextField;
export type InputProps = TextFieldProps;

const styles = StyleSheet.create({
  field: { gap: Spacing.xs },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    paddingHorizontal: Spacing.md,
    minHeight: MinTouchTarget + 2,
  },
  multiline: { alignItems: 'flex-start', paddingVertical: Spacing.sm },
  // The box draws the focus ring; a zero-width solid outline replaces the browser's own one (`auto` ignores the width).
  input: { flex: 1, minWidth: 0, fontFamily: Fonts.sans, paddingVertical: Spacing.sm, outlineStyle: 'solid', outlineWidth: 0 },
  multilineInput: { minHeight: 88 },
  eyeBtn: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  flex: { flex: 1 },
  pointer: { cursor: 'pointer' },
});
