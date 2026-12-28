import { StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONE_STYLE: Record<StatusTone, { bg: string; color: string; iconColor: 'success' | 'warning' | 'danger' | 'info' | 'textSecondary'; defaultIcon: IconName }> = {
  success: { bg: '#D1FAE5', color: '#065F46', iconColor: 'success', defaultIcon: 'checkmark-circle-outline' },
  warning: { bg: '#FEF3C7', color: '#92400E', iconColor: 'warning', defaultIcon: 'pause-circle-outline' },
  danger: { bg: '#FEE2E2', color: '#991B1B', iconColor: 'danger', defaultIcon: 'close-circle-outline' },
  info: { bg: '#DBEAFE', color: '#1D4ED8', iconColor: 'info', defaultIcon: 'information-circle-outline' },
  neutral: { bg: '#F1F5F9', color: '#475569', iconColor: 'textSecondary', defaultIcon: 'ellipse-outline' },
};

/**
 * Accessible status pill that ALWAYS pairs an icon + clear text label (never color alone).
 */
export function StatusBadge({
  label,
  tone = 'neutral',
  icon,
  bg,
  color,
}: {
  label: string;
  tone?: StatusTone;
  icon?: IconName;
  bg?: string;
  color?: string;
}) {
  const palette = TONE_STYLE[tone];
  const resolvedBg = bg ?? palette.bg;
  const resolvedColor = color ?? palette.color;
  return (
    <View style={[styles.badge, { backgroundColor: resolvedBg }]} accessibilityRole="text">
      <Icon name={icon ?? palette.defaultIcon} size={13} color={palette.iconColor} />
      <ThemedText type="caption" style={[styles.text, { color: resolvedColor }]} numberOfLines={1}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
    borderRadius: Radius.full,
    alignSelf: 'flex-start',
  },
  text: {
    fontWeight: '700',
  },
});
