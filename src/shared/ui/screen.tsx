import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  type RefreshControlProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { MaxContentWidth, Spacing } from '@/shared/theme/theme';
import { ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { ThemedView } from '@/shared/ui/themed-view';

type ScreenProps = {
  children: ReactNode;
  /** Safe-area edges to pad. Default excludes `top` because headers already handle it. */
  edges?: Edge[];
  /** Wrap content in a ScrollView with standard padding (for forms / static pages). */
  scroll?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
};

/**
 * Standard screen wrapper (R9): theme background + safe area + keyboard avoidance + max width
 * for tablet/web. Every route screen renders inside it. List screens pass a FlatList as child;
 * static pages use `scroll`.
 */
export function Screen({ children, edges = ['bottom', 'left', 'right'], scroll, refreshControl, style, contentStyle }: ScreenProps) {
  return (
    <ThemedView style={styles.root}>
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <SafeAreaView edges={edges} style={[styles.content, style]}>
          {scroll ? (
            <ScrollView
              contentContainerStyle={[styles.scrollContent, contentStyle]}
              keyboardShouldPersistTaps="handled"
              refreshControl={refreshControl}>
              {children}
            </ScrollView>
          ) : (
            children
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

/** Standard padding/gap for FlatList `contentContainerStyle` so lists match `scroll` pages. */
export const listContentStyle = { padding: Spacing.three, gap: Spacing.three, paddingBottom: Spacing.five } as const;

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flex: 1, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  scrollContent: { padding: Spacing.three, gap: Spacing.three, paddingBottom: Spacing.five },
});

/** Loading skeleton or error state for a screen whose query has no data yet. */
export function ScreenFallback({ error, onRetry, count = 4 }: { error: unknown; onRetry: () => void; count?: number }) {
  return (
    <Screen scroll>
      {error ? <ErrorState onRetry={onRetry} /> : <SkeletonList count={count} height={110} />}
    </Screen>
  );
}
