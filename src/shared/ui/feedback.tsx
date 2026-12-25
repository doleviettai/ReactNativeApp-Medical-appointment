import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Platform, StyleSheet, View, type DimensionValue } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Empty list / no results placeholder (web `<EmptyState>`). */
export function EmptyState({
  icon = 'file-tray-outline',
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.empty, { borderColor: theme.border }]}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.backgroundElement }]}>
        <Icon name={icon} size={26} color="textTertiary" />
      </View>
      <ThemedText type="heading" style={styles.center}>
        {title}
      </ThemedText>
      {description ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
          {description}
        </ThemedText>
      ) : null}
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

/** Load failure with retry (web `<ErrorState>`). */
export function ErrorState({ onRetry, description }: { onRetry: () => void; description?: string }) {
  return (
    <EmptyState
      icon="cloud-offline-outline"
      title="Không tải được dữ liệu"
      description={description ?? 'Kiểm tra kết nối mạng rồi thử lại.'}
      action={<Button title="Thử lại" icon="refresh" variant="secondary" size="sm" onPress={onRetry} />}
    />
  );
}

/** Pulsing placeholder block (web `.skeleton`). */
export function Skeleton({ height = 16, width = '100%', radius = Radius.sm }: { height?: number; width?: DimensionValue; radius?: number }) {
  const theme = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.5));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 600, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(opacity, { toValue: 0.5, duration: 600, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <Animated.View style={{ height, width, borderRadius: radius, backgroundColor: theme.backgroundSelected, opacity }} />;
}

/** A column of skeleton cards for list loading states. */
export function SkeletonList({ count = 3, height = 120 }: { count?: number; height?: number }) {
  return (
    <View style={styles.skeletonList} accessibilityLabel="Đang tải dữ liệu" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} height={height} radius={Radius.md} />
      ))}
    </View>
  );
}

function isInlineTextNode(node: ReactNode): boolean {
  if (typeof node === 'string' || typeof node === 'number') return true;
  if (Array.isArray(node)) {
    return (
      node.length > 0 &&
      node.every(
        (n) =>
          n === null ||
          n === undefined ||
          typeof n === 'boolean' ||
          typeof n === 'string' ||
          typeof n === 'number',
      )
    );
  }
  return false;
}

/** Inline colored notice box (info / warning / success / danger). */
export function Notice({
  tone = 'info',
  icon,
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'success' | 'danger';
  icon?: IconName;
  title?: string;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const palette = {
    info: { bg: theme.primarySoft, fg: 'primary' as const, icon: 'information-circle-outline' as IconName },
    warning: { bg: theme.warningSoft, fg: 'warningText' as const, icon: 'alert-circle-outline' as IconName },
    success: { bg: theme.successSoft, fg: 'successText' as const, icon: 'checkmark-circle-outline' as IconName },
    danger: { bg: theme.dangerSoft, fg: 'dangerText' as const, icon: 'close-circle-outline' as IconName },
  }[tone];
  return (
    <View style={[styles.notice, { backgroundColor: palette.bg }]}>
      <Icon name={icon ?? palette.icon} size={18} color={palette.fg} />
      <View style={styles.noticeBody}>
        {title ? (
          <ThemedText type="smallBold" themeColor={palette.fg}>
            {title}
          </ThemedText>
        ) : null}
        {isInlineTextNode(children) ? <ThemedText type="small">{children}</ThemedText> : children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.five,
    paddingHorizontal: Spacing.four,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: Radius.lg,
  },
  emptyIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  action: { marginTop: Spacing.two },
  skeletonList: { gap: Spacing.three },
  notice: { flexDirection: 'row', gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.md },
  noticeBody: { flex: 1, gap: 2 },
});
