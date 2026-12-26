import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { MinTouchTarget, Radius, Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'onPrimary' | 'soft';
type Size = 'sm' | 'md' | 'lg';

const VARIANT: Record<Variant, { bg: ThemeColor | 'transparent'; fg: ThemeColor; border?: ThemeColor }> = {
  primary: { bg: 'primary', fg: 'onPrimary' },
  soft: { bg: 'primarySoft', fg: 'primary' },
  success: { bg: 'success', fg: 'onPrimary' },
  danger: { bg: 'danger', fg: 'onPrimary' },
  secondary: { bg: 'surface', fg: 'text', border: 'border' },
  ghost: { bg: 'transparent', fg: 'textSecondary' },
  onPrimary: { bg: 'surface', fg: 'primary' },
};

const SIZE: Record<Size, { height: number; paddingHorizontal: number; icon: number }> = {
  sm: { height: MinTouchTarget, paddingHorizontal: Spacing.md, icon: 16 },
  md: { height: MinTouchTarget, paddingHorizontal: Spacing.lg, icon: 18 },
  lg: { height: 50, paddingHorizontal: Spacing.xxl, icon: 19 },
};

export type ButtonProps = {
  title: string;
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  iconRight,
  loading,
  disabled,
  fullWidth,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const theme = useTheme();
  const { scale } = useTextScale();
  const [focused, setFocused] = useState(false);
  const v = VARIANT[variant];
  const s = SIZE[size];
  const inactive = disabled || loading;
  const isWeb = Platform.OS === 'web';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed, hovered }) => [
        styles.base,
        isWeb && !inactive && styles.pointer,
        {
          // minHeight (not height) so larger text can grow the button instead of clipping it.
          minHeight: Math.max(MinTouchTarget, Math.round(s.height * scale)),
          paddingHorizontal: s.paddingHorizontal,
          backgroundColor:
            isWeb && hovered && !inactive && variant === 'ghost'
              ? theme.surfaceSubtle
              : v.bg === 'transparent'
                ? 'transparent'
                : theme[v.bg],
          borderColor:
            isWeb && focused && !inactive
              ? theme.primaryDark
              : isWeb && hovered && !inactive && variant === 'secondary'
                ? theme.primary
                : v.border
                  ? theme[v.border]
                  : 'transparent',
          boxShadow: isWeb && focused && !inactive ? `0 0 0 3px ${theme.primarySoft}` : undefined,
        },
        fullWidth && styles.fullWidth,
        isWeb && hovered && !inactive && variant !== 'ghost' && styles.hovered,
        pressed && !inactive && styles.pressed,
        inactive && styles.disabled,
        style,
      ]}>
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator size="small" color={theme[v.fg]} />
        ) : icon ? (
          <Icon name={icon} size={Math.round(s.icon * scale)} color={v.fg} />
        ) : null}
        <ThemedText
          type={size === 'lg' ? 'heading' : 'label'}
          themeColor={v.fg}
          numberOfLines={scale > 1 ? 2 : 1}
          style={styles.text}>
          {title}
        </ThemedText>
        {iconRight && !loading ? <Icon name={iconRight} size={Math.round(s.icon * scale)} color={v.fg} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xs },
  text: { flexShrink: 1, textAlign: 'center' },
  fullWidth: { alignSelf: 'stretch' },
  pressed: { opacity: 0.84 },
  hovered: { opacity: 0.92 },
  pointer: { cursor: 'pointer' },
  disabled: { opacity: 0.45 },
});
