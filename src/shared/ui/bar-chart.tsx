import { ScrollView, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Charts drawn with plain Views (the web app used recharts; no chart package is added here — R10).
 * Good enough for counts per day / per category; values are also printed so nothing relies on color.
 */
export interface ColumnDatum {
  key: string;
  label: string;
  value: number;
  /** Optional second series drawn inside the first (e.g. completed out of total). */
  inner?: number;
}

export function ColumnChart({
  data,
  height = 160,
  color,
  innerColor,
  accessibilityLabel,
}: {
  data: ColumnDatum[];
  height?: number;
  color?: string;
  innerColor?: string;
  accessibilityLabel: string;
}) {
  const theme = useTheme();
  const max = Math.max(1, ...data.map((d) => d.value));
  const wide = data.length > 10;
  const bars = (
    <View style={[styles.columns, { height: height + 40 }, wide && { width: data.length * 34 }]}>
      {data.map((d) => (
        <View key={d.key} style={styles.column}>
          <ThemedText type="smallBold" style={styles.colValue}>
            {d.value}
          </ThemedText>
          <View style={[styles.track, { height }]}>
            <View
              style={[
                styles.bar,
                { height: `${(d.value / max) * 100}%`, backgroundColor: color ?? theme.primary },
              ]}>
              {d.inner ? (
                <View
                  style={[
                    styles.inner,
                    { height: `${(d.inner / Math.max(1, d.value)) * 100}%`, backgroundColor: innerColor ?? theme.accent },
                  ]}
                />
              ) : null}
            </View>
          </View>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.colLabel}>
            {d.label}
          </ThemedText>
        </View>
      ))}
    </View>
  );
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      {wide ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {bars}
        </ScrollView>
      ) : (
        bars
      )}
    </View>
  );
}

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** Text shown at the end of the bar (defaults to `value`). */
  display?: string;
  color?: string;
}

/** Horizontal bars ranked by value (web: "Phân bổ theo chuyên khoa", revenue by doctor). */
export function BarList({ data, color, emptyText = 'Chưa có dữ liệu' }: { data: BarDatum[]; color?: string; emptyText?: string }) {
  const theme = useTheme();
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.length) {
    return (
      <ThemedText type="small" themeColor="textSecondary">
        {emptyText}
      </ThemedText>
    );
  }
  return (
    <View style={styles.list}>
      {data.map((d) => (
        <View key={d.key} style={styles.barRow} accessible accessibilityLabel={`${d.label}: ${d.display ?? d.value}`}>
          <View style={styles.barHead}>
            <ThemedText type="small" numberOfLines={1} style={styles.flex}>
              {d.label}
            </ThemedText>
            <ThemedText type="smallBold">{d.display ?? d.value}</ThemedText>
          </View>
          <View style={[styles.hTrack, { backgroundColor: theme.backgroundElement }]}>
            <View
              style={[
                styles.hBar,
                { width: `${(d.value / max) * 100}%`, backgroundColor: d.color ?? color ?? theme.primary },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Color legend for charts. */
export function Legend({ items }: { items: [string, string][] }) {
  return (
    <View style={styles.legend}>
      {items.map(([label, color]) => (
        <View key={label} style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: color }]} />
          <ThemedText type="small" themeColor="textSecondary">
            {label}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.one + 2 },
  column: { flex: 1, alignItems: 'center', gap: 4, minWidth: 26 },
  colValue: { fontSize: 11, lineHeight: 14 },
  track: { width: '100%', maxWidth: 32, justifyContent: 'flex-end' },
  bar: { width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4, justifyContent: 'flex-end', overflow: 'hidden', minHeight: 2 },
  inner: { width: '100%' },
  colLabel: { fontSize: 11, lineHeight: 14 },
  list: { gap: Spacing.three - 4 },
  barRow: { gap: 6 },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  hTrack: { height: 8, borderRadius: Radius.full, overflow: 'hidden' },
  hBar: { height: '100%', borderRadius: Radius.full },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 3 },
});
