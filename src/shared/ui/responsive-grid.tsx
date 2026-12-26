import { Children, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { Spacing } from '@/shared/theme/theme';

export type ResponsiveGridProps = {
  children: ReactNode;
  /** Columns on mobile (< 768px). Default 1. */
  mobileColumns?: 1 | 2;
  /** Columns on tablet (768–1023px). Default 2. */
  tabletColumns?: 1 | 2 | 3;
  /** Columns on desktop (>= 1024px). Default 3. */
  desktopColumns?: 1 | 2 | 3 | 4;
  gap?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * Multi-column responsive grid built on Flexbox rows + `useResponsiveLayout()`.
 * Guarantees equal-width columns with zero horizontal overflow at 360, 768, 1024, and 1440px.
 */
export function ResponsiveGrid({
  children,
  mobileColumns = 1,
  tabletColumns = 2,
  desktopColumns = 3,
  gap = Spacing.lg,
  style,
}: ResponsiveGridProps) {
  const { isMobile, isDesktop } = useResponsiveLayout();
  const cols = isMobile ? mobileColumns : isDesktop ? desktopColumns : tabletColumns;
  const items = Children.toArray(children).filter(Boolean);

  if (cols === 1) {
    return <View style={[{ gap }, style]}>{items}</View>;
  }

  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }

  return (
    <View style={[{ gap }, style]}>
      {rows.map((row, rowIdx) => (
        <View key={rowIdx} style={[styles.row, { gap }]}>
          {row.map((child, colIdx) => (
            <View key={colIdx} style={styles.cell}>
              {child}
            </View>
          ))}
          {row.length < cols
            ? Array.from({ length: cols - row.length }, (_, padIdx) => (
                <View key={`pad-${padIdx}`} style={styles.cell} />
              ))
            : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  cell: {
    flex: 1,
    minWidth: 0,
  },
});
