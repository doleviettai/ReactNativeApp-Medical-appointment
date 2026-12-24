import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Navigation row with icon, label, optional hint/badge and chevron (replaces sidebar links). */
export function MenuRow({
  icon,
  label,
  hint,
  badge,
  tone = 'primary',
  onPress,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  badge?: number;
  tone?: ThemeColor;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.backgroundElement : 'transparent' }]}>
      <View style={[styles.icon, { backgroundColor: tone === 'danger' ? theme.dangerSoft : theme.primarySoft }]}>
        <Icon name={icon} size={19} color={tone} />
      </View>
      <View style={styles.body}>
        <ThemedText type="smallBold" themeColor={tone === 'danger' ? 'danger' : 'text'}>
          {label}
        </ThemedText>
        {hint ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
            {hint}
          </ThemedText>
        ) : null}
      </View>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: theme.danger }]}>
          <ThemedText type="smallBold" themeColor="onPrimary" style={styles.badgeText}>
            {badge}
          </ThemedText>
        </View>
      ) : null}
      <Icon name="chevron-forward" size={18} color="textTertiary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, padding: Spacing.two + 2, borderRadius: Radius.md, minHeight: 56 },
  icon: { width: 38, height: 38, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 1 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { fontSize: 12, lineHeight: 16 },
});
