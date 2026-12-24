import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Two-to-four way toggle (web `<Segmented>` / `.segmented` button group). */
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
    <View accessibilityRole="tablist" style={[styles.wrap, { backgroundColor: theme.backgroundElement }]}>
      {options.map((o) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.id)}
            style={[styles.item, active && { backgroundColor: theme.surface, boxShadow: '0 1px 2px rgba(15,23,42,0.12)' }]}>
            {o.icon ? <Icon name={o.icon} size={15} color={active ? 'primary' : 'textSecondary'} /> : null}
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
  wrap: { flexDirection: 'row', borderRadius: Radius.md, padding: 3, gap: 3 },
  item: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    borderRadius: Radius.sm,
    paddingHorizontal: Spacing.two,
  },
});
