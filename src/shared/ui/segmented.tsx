import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { MinTouchTarget, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Clean two-to-four way segmented control with >= 44pt touch targets and border-led active pill. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: string; icon?: IconName; count?: number }[];
  onChange: (id: T) => void;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.wrap, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      {options.map((o) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.id)}
            style={({ pressed, hovered }) => [
              styles.item,
              Platform.OS === 'web' && styles.pointer,
              active && {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
              !active && Platform.OS === 'web' && hovered && { backgroundColor: theme.surfaceSubtle },
              pressed && { opacity: 0.85 },
            ]}>
            {o.icon ? <Icon name={o.icon} size={16} color={active ? 'primary' : 'textSecondary'} /> : null}
            <ThemedText type="label" themeColor={active ? 'primary' : 'textSecondary'} numberOfLines={1}>
              {o.label}
              {o.count !== undefined ? ` (${o.count})` : ''}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: Spacing.xs,
    gap: Spacing.xs,
  },
  item: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: MinTouchTarget,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'transparent',
    paddingHorizontal: Spacing.sm,
  },
  pointer: { cursor: 'pointer' },
});
