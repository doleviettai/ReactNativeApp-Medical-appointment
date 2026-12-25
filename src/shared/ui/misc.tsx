import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { DoctorStage } from '@/core/domain/appointment-rules';
import type { AppointmentStatus } from '@/core/domain/types';
import { DOCTOR_STAGE_META, STATUS_META } from '@/shared/i18n/vi';
import { Radius, Spacing, statusPalette, type ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { FilterChip } from '@/shared/ui/chip';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Colored status pill with indicator dot — adapts automatically to light/dark theme tokens. */
export function StatusBadge({ status, stage }: { status?: AppointmentStatus; stage?: DoctorStage }) {
  const theme = useTheme();
  const meta = stage ? DOCTOR_STAGE_META[stage] : STATUS_META[status ?? 'pending'];
  const palette = statusPalette(theme, meta.tone);
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <View style={[styles.dot, { backgroundColor: palette.dot }]} />
      <ThemedText type="caption" style={[styles.badgeText, { color: palette.text }]} numberOfLines={1}>
        {meta.label}
      </ThemedText>
    </View>
  );
}

/** Icon + label on the left, value on the right (used in info boxes). */
export function InfoRow({
  icon,
  iconColor = 'primary',
  label,
  value,
  valueColor = 'text',
}: {
  icon: IconName;
  iconColor?: ThemeColor;
  label: string;
  value: ReactNode;
  valueColor?: ThemeColor;
}) {
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoLabel}>
        <Icon name={icon} size={16} color={iconColor} />
        <ThemedText type="small" themeColor="textSecondary">
          {label}
        </ThemedText>
      </View>
      {typeof value === 'string' || typeof value === 'number' ? (
        <ThemedText type="smallBold" themeColor={valueColor} style={styles.infoValue}>
          {value}
        </ThemedText>
      ) : (
        value
      )}
    </View>
  );
}

/** Section title + optional description and right-side action. */
export function SectionHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionText}>
        <ThemedText type="subtitle">{title}</ThemedText>
        {description ? (
          <ThemedText type="small" themeColor="textSecondary">
            {description}
          </ThemedText>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/** Horizontally scrolling filter pills. */
export function FilterBar<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterBar}>
      {options.map((o) => (
        <FilterChip key={o.id} label={o.label} count={o.count} selected={o.id === value} onPress={() => onChange(o.id)} />
      ))}
    </ScrollView>
  );
}

/** Soft rounded surface container for supporting details. */
export function InfoBox({ children, tone = 'surfaceSubtle' }: { children: ReactNode; tone?: ThemeColor }) {
  const theme = useTheme();
  return (
    <View style={[styles.infoBox, { backgroundColor: theme[tone] }]}>
      {typeof children === 'string' ? <ThemedText type="small">{children}</ThemedText> : children}
    </View>
  );
}

/** Square icon tile used on quick actions and specialty cards. */
export function IconTile({ icon, color, background, size = 48 }: { icon: IconName; color: string; background: string; size?: number }) {
  return (
    <View style={[styles.tile, { width: size, height: size, backgroundColor: background }]}>
      <Icon name={icon} size={size * 0.5} rawColor={color} />
    </View>
  );
}

export function Divider() {
  const theme = useTheme();
  return <View style={{ height: 1, backgroundColor: theme.borderSubtle }} />;
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md - 2,
    paddingVertical: Spacing.xs,
  },
  badgeText: { fontWeight: '600' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  infoLabel: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm - 2, flexShrink: 1 },
  infoValue: { textAlign: 'right', flexShrink: 1 },
  section: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: Spacing.md, flexWrap: 'wrap' },
  sectionText: { flex: 1, minWidth: 200, gap: 2 },
  filterBar: { gap: Spacing.sm, paddingVertical: Spacing.xs },
  infoBox: { borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.md, gap: Spacing.sm },
  tile: { borderRadius: Radius.md, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
});
