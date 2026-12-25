import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing, statusPalette, type StatusTone } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ThemedText } from '@/shared/ui/themed-text';

/** Small static tag, e.g. specialty name or availability pill. */
export function Chip({ label, tone }: { label: string; tone?: StatusTone }) {
  const theme = useTheme();
  const palette = tone ? statusPalette(theme, tone) : { bg: theme.primarySoft, text: theme.primary, dot: theme.primary };
  return (
    <View style={[styles.tag, { backgroundColor: palette.bg }]}>
      <ThemedText type="caption" style={[styles.tagText, { color: palette.text }]} numberOfLines={1}>
        {label}
      </ThemedText>
    </View>
  );
}

/** Selectable pill used for filters (specialties, status tabs). Touch target >= 44pt via height + hitSlop. */
export function FilterChip({
  label,
  selected,
  count,
  onPress,
}: {
  label: string;
  selected: boolean;
  count?: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
      style={({ pressed, hovered }) => [
        styles.filter,
        Platform.OS === 'web' && styles.pointer,
        {
          backgroundColor: selected ? theme.primary : hovered && Platform.OS === 'web' ? theme.surfaceSubtle : theme.surface,
          borderColor: selected ? theme.primary : hovered && Platform.OS === 'web' ? theme.primary : theme.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      <ThemedText type="smallBold" themeColor={selected ? 'onPrimary' : 'textSecondary'}>
        {label}
        {count !== undefined ? ` (${count})` : ''}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tag: {
    alignSelf: 'flex-start',
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md - 2,
    paddingVertical: Spacing.xs,
  },
  tagText: { fontWeight: '600' },
  filter: {
    borderRadius: Radius.full,
    borderWidth: 1,
    paddingHorizontal: Spacing.md + 2,
    paddingVertical: Spacing.sm,
    minHeight: 40,
    justifyContent: 'center',
  },
  pointer: { cursor: 'pointer' },
});
