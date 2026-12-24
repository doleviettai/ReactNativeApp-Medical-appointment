import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ThemedText } from '@/shared/ui/themed-text';

/** Small static tag, e.g. specialty name. */
export function Chip({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.tag, { backgroundColor: theme.primarySoft }]}>
      <ThemedText type="smallBold" themeColor="primary" numberOfLines={1} style={styles.tagText}>
        {label}
      </ThemedText>
    </View>
  );
}

/** Selectable pill used for filters (specialties, status tabs). */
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
      hitSlop={5}
      style={[
        styles.filter,
        {
          backgroundColor: selected ? theme.primary : theme.backgroundElement,
        },
      ]}>
      <ThemedText type="label" themeColor={selected ? 'onPrimary' : 'textSecondary'}>
        {label}
        {count !== undefined ? ` · ${count}` : ''}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tag: { alignSelf: 'flex-start', borderRadius: Radius.full, paddingHorizontal: Spacing.two + 2, paddingVertical: 2 },
  tagText: { fontSize: 12 },
  filter: { borderRadius: Radius.full, paddingHorizontal: Spacing.three - 2, paddingVertical: Spacing.two - 1, minHeight: 34, justifyContent: 'center' },
});
