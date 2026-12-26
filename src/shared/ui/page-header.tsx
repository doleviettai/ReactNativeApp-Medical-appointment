import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Spacing } from '@/shared/theme/theme';
import { ThemedText } from '@/shared/ui/themed-text';

export type PageHeaderProps = {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  /** Primary action button or control placed on the right (wraps cleanly on narrow screens). */
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

/**
 * Consistent page-level header across Client, Doctor, and Admin portals.
 * Uses the design-system type ramp (24px title, 14px subtitle/eyebrow) and wraps cleanly on 360px mobile.
 */
export function PageHeader({ title, subtitle, eyebrow, action, style }: PageHeaderProps) {
  return (
    <View style={[styles.container, style]}>
      <View style={styles.textBlock}>
        {eyebrow ? (
          <ThemedText type="label" themeColor="primary">
            {eyebrow}
          </ThemedText>
        ) : null}
        <ThemedText type="title">{title}</ThemedText>
        {subtitle ? (
          <ThemedText type="small" themeColor="textSecondary">
            {subtitle}
          </ThemedText>
        ) : null}
      </View>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: Spacing.lg,
    flexWrap: 'wrap',
  },
  textBlock: {
    flex: 1,
    minWidth: 220,
    gap: Spacing.xs,
  },
  action: {
    flexShrink: 0,
  },
});
