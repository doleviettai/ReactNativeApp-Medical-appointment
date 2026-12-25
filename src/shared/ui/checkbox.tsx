import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Accessible checkbox (no built-in checkbox in React Native). */
export function Checkbox({
  label,
  checked,
  onChange,
  error,
  accessibilityLabel,
}: {
  label?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  error?: string;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ checked }}
        onPress={() => onChange(!checked)}
        style={styles.row}
        hitSlop={6}>
        <View
          style={[
            styles.box,
            { borderColor: error ? theme.danger : checked ? theme.primary : theme.border, backgroundColor: checked ? theme.primary : theme.surface },
          ]}>
          {checked ? <Icon name="checkmark" size={15} color="onPrimary" /> : null}
        </View>
        {label ? (
          <ThemedText type="small" style={styles.label}>
            {label}
          </ThemedText>
        ) : null}
      </Pressable>
      {error ? (
        <ThemedText type="small" themeColor="danger">
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  box: { width: 22, height: 22, borderRadius: Radius.sm - 2, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1 },
});
