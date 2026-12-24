import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Radius, Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'onPrimary';
type Size = 'sm' | 'md' | 'lg';

const VARIANT: Record<Variant, { bg: ThemeColor | 'transparent'; fg: ThemeColor; border?: ThemeColor }> = {
  primary: { bg: 'primary', fg: 'onPrimary' },
  success: { bg: 'success', fg: 'onPrimary' },
  danger: { bg: 'danger', fg: 'onPrimary' },
  secondary: { bg: 'surface', fg: 'text', border: 'border' },
  ghost: { bg: 'transparent', fg: 'textSecondary' },
  onPrimary: { bg: 'surface', fg: 'primary' },
};

const SIZE: Record<Size, { height: number; paddingHorizontal: number; icon: number }> = {
  sm: { height: 36, paddingHorizontal: Spacing.three - 4, icon: 15 },
  md: { height: 44, paddingHorizontal: Spacing.three, icon: 17 },
  lg: { height: 50, paddingHorizontal: Spacing.four, icon: 18 },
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
  const v = VARIANT[variant];
  const s = SIZE[size];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      hitSlop={size === 'sm' ? 6 : 0}
      style={({ pressed }) => [
        styles.base,
        {
          // minHeight (not height) so larger text can grow the button instead of clipping it.
          minHeight: s.height * scale,
          paddingHorizontal: s.paddingHorizontal,
          backgroundColor: v.bg === 'transparent' ? 'transparent' : theme[v.bg],
          borderColor: v.border ? theme[v.border] : 'transparent',
        },
        fullWidth && styles.fullWidth,
        pressed && !inactive && styles.pressed,
        inactive && styles.disabled,
        style,
      ]}>
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator size="small" color={theme[v.fg]} />
        ) : icon ? (
          <Icon name={icon} size={s.icon * scale} color={v.fg} />
        ) : null}
        <ThemedText type="label" themeColor={v.fg} numberOfLines={scale > 1 ? 2 : 1} style={[styles.text, size === 'lg' && styles.lgText]}>
          {title}
        </ThemedText>
        {iconRight && !loading ? <Icon name={iconRight} size={s.icon * scale} color={v.fg} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: Radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: 4 },
  text: { flexShrink: 1, textAlign: 'center' },
  fullWidth: { alignSelf: 'stretch' },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },
  lgText: { fontSize: 15 },
});
