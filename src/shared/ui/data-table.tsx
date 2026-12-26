import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { ThemedText } from '@/shared/ui/themed-text';

export type DataTableColumn<T> = {
  key: string;
  header: string;
  flex?: number;
  width?: number;
  align?: 'left' | 'right' | 'center';
  render: (item: T) => ReactNode;
};

/**
 * Clean Desktop Web Data Table (used when `isDesktop` is true; mobile/tablet renders Cards instead).
 * Supports hover highlight, aligned columns, and accessible row clicks.
 */
export function DataTable<T>({
  data,
  columns,
  keyExtractor,
  onRowPress,
  empty,
}: {
  data: readonly T[];
  columns: readonly DataTableColumn<T>[];
  keyExtractor: (item: T) => string;
  onRowPress?: (item: T) => void;
  empty?: ReactNode;
}) {
  const theme = useTheme();

  if (data.length === 0 && empty) {
    return <>{empty}</>;
  }

  return (
    <View style={[styles.table, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {/* Header Row */}
      <View style={[styles.headerRow, { backgroundColor: theme.surfaceSubtle, borderBottomColor: theme.border }]}>
        {columns.map((col) => (
          <View
            key={col.key}
            style={[
              styles.cell,
              col.width ? { width: col.width, flexGrow: 0, flexShrink: 0 } : { flex: col.flex ?? 1 },
              col.align === 'right' && styles.alignRight,
              col.align === 'center' && styles.alignCenter,
            ]}>
            <ThemedText type="caption" themeColor="textSecondary" style={styles.headerText} numberOfLines={1}>
              {col.header}
            </ThemedText>
          </View>
        ))}
      </View>

      {/* Body Rows */}
      {data.map((item, idx) => {
        const isLast = idx === data.length - 1;
        const rowContent = columns.map((col) => (
          <View
            key={col.key}
            style={[
              styles.cell,
              col.width ? { width: col.width, flexGrow: 0, flexShrink: 0 } : { flex: col.flex ?? 1 },
              col.align === 'right' && styles.alignRight,
              col.align === 'center' && styles.alignCenter,
            ]}>
            {col.render(item)}
          </View>
        ));

        if (!onRowPress) {
          return (
            <View
              key={keyExtractor(item)}
              style={[styles.row, !isLast && { borderBottomWidth: 1, borderBottomColor: theme.borderSubtle }]}>
              {rowContent}
            </View>
          );
        }

        return (
          <Pressable
            key={keyExtractor(item)}
            accessibilityRole="button"
            onPress={() => onRowPress(item)}
            style={({ pressed, hovered }) => [
              styles.row,
              Platform.OS === 'web' && styles.pointer,
              !isLast && { borderBottomWidth: 1, borderBottomColor: theme.borderSubtle },
              hovered && { backgroundColor: theme.surfaceSubtle },
              pressed && { opacity: 0.9 },
            ]}>
            {rowContent}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  table: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingHorizontal: Spacing.md,
    minHeight: 44,
  },
  headerText: { fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    minHeight: 56,
  },
  cell: {
    paddingHorizontal: Spacing.sm,
    justifyContent: 'center',
    minWidth: 0,
  },
  alignRight: { alignItems: 'flex-end' },
  alignCenter: { alignItems: 'center' },
  pointer: { cursor: 'pointer' },
});
