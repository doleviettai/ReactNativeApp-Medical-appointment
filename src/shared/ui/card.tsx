import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';

type CardProps = ViewProps & {
  onPress?: () => void;
  /** Colored left border (e.g. upcoming appointment banner). */
  accent?: string;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /**
   * Controls (buttons, checkbox, switch) of a pressable card. They render beside / below the
   * pressable area, never inside it: nested buttons are invalid HTML on web and unreachable for
   * screen readers on native.
   */
  leading?: ReactNode;
  footer?: ReactNode;
};

/** Clean white surface with continuous soft corners and crisp hairline border (no harsh shadows). */
export function Card({
  onPress,
  accent,
  padded = true,
  style,
  children,
  accessibilityLabel,
  leading,
  footer,
  ...rest
}: CardProps) {
  const theme = useTheme();
  const base = [
    styles.card,
    { backgroundColor: theme.surface, borderColor: theme.border },
    padded && styles.padded,
    accent ? { borderLeftWidth: 4, borderLeftColor: accent } : null,
    style,
  ];
  if (!onPress) {
    return (
      <View style={base} {...rest}>
        {leading}
        {children}
        {footer}
      </View>
    );
  }
  if (leading || footer) {
    const gap = StyleSheet.flatten(style)?.gap;
    return (
      <View style={base} {...rest}>
        <View style={styles.main}>
          {leading}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            onPress={onPress}
            style={({ pressed, hovered }) => [
              styles.body,
              { gap },
              Platform.OS === 'web' && styles.pointer,
              Platform.OS === 'web' && hovered && { opacity: 0.95 },
              pressed && styles.pressed,
            ]}>
            {children}
          </Pressable>
        </View>
        {footer}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed, hovered }) => [
        base,
        Platform.OS === 'web' && styles.pointer,
        Platform.OS === 'web' && hovered && { borderColor: theme.primary },
        pressed && [{ borderColor: theme.primary, backgroundColor: theme.surfaceSubtle }, styles.pressed],
      ]}
      {...rest}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  padded: { padding: Spacing.lg },
  pressed: { opacity: 0.94 },
  pointer: { cursor: 'pointer' },
  main: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  body: { flex: 1 },
});
