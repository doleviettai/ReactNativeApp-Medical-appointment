import type { ReactNode, Ref } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type RefreshControlProps,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { MaxContentWidth, MaxFormWidth, Spacing } from '@/shared/theme/theme';
import { ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { ThemedView } from '@/shared/ui/themed-view';

type ScreenProps = {
  children: ReactNode;
  /** Safe-area edges to pad. Default excludes `top` because headers already handle it. */
  edges?: Edge[];
  /** Wrap content in a ScrollView with standard padding (for forms / static pages). */
  scroll?: boolean;
  /** Constrain simple forms to a comfortable reading width (ignored on wide dashboards). */
  narrow?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  /** With `scroll`: lets the screen bring a section into view. */
  scrollRef?: Ref<ScrollViewInstance>;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
};

/**
 * Standard screen wrapper (R9):
 * - Full-width ScrollView / list container so the browser scrollbar always sits flush on the right edge.
 * - Inner content is bounded to `MaxContentWidth` (1280px) centered on Desktop Web, with
 *   16px padding on Mobile, 24px on Tablet, and 32px on Desktop Web.
 */
export function Screen({
  children,
  edges = ['bottom', 'left', 'right'],
  scroll,
  narrow,
  refreshControl,
  scrollRef,
  style,
  contentStyle,
}: ScreenProps) {
  const { horizontalPadding, isDesktop } = useResponsiveLayout();
  const maxWidth = narrow ? MaxFormWidth : MaxContentWidth;

  return (
    <ThemedView style={styles.root}>
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <SafeAreaView edges={isDesktop ? [] : edges} style={[styles.safeFull, style]}>
          {scroll ? (
            <ScrollView
              ref={scrollRef}
              style={styles.root}
              contentInsetAdjustmentBehavior="automatic"
              contentContainerStyle={[
                styles.scrollOuter,
                { paddingHorizontal: horizontalPadding },
              ]}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={Platform.OS === 'web'}
              refreshControl={refreshControl}>
              <View style={[styles.inner, { maxWidth }, contentStyle]}>{children}</View>
            </ScrollView>
          ) : (
            <View style={[styles.nonScrollInner, narrow && { maxWidth: MaxFormWidth }]}>{children}</View>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

/** Static fallback padding/gap for FlatList `contentContainerStyle`. */
export const listContentStyle = { padding: Spacing.lg, gap: Spacing.lg, paddingBottom: Spacing.xxxl } as const;

/**
 * Responsive FlatList/SectionList `contentContainerStyle`:
 * FlatList itself stays full-width (scrollbar flush right on web) while its content container
 * centers cleanly within `MaxContentWidth` (1280px) with 16px / 24px / 32px horizontal padding.
 */
export function useListContentStyle() {
  const { horizontalPadding } = useResponsiveLayout();
  return {
    width: '100%' as const,
    maxWidth: MaxContentWidth,
    alignSelf: 'center' as const,
    paddingHorizontal: horizontalPadding,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxxl,
    gap: Spacing.lg,
  };
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeFull: { flex: 1, width: '100%' },
  scrollOuter: {
    flexGrow: 1,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxxl,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    gap: Spacing.lg,
  },
  nonScrollInner: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
  },
});

/** Standard design-system alias for Screen. */
export const ScreenContainer = Screen;

/** Loading skeleton or error state for a screen whose query has no data yet. */
export function ScreenFallback({ error, onRetry, count = 4 }: { error: unknown; onRetry: () => void; count?: number }) {
  return (
    <Screen scroll>
      {error ? <ErrorState onRetry={onRetry} /> : <SkeletonList count={count} height={110} />}
    </Screen>
  );
}
