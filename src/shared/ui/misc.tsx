import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { DoctorStage } from '@/core/domain/appointment-rules';
import type { AppointmentStatus } from '@/core/domain/types';
import { DOCTOR_STAGE_META, STATUS_META } from '@/shared/i18n/vi';
import { Radius, Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { FilterChip } from '@/shared/ui/chip';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Colored status pill with dot (web `PatientStatusBadge` / doctor `StatusBadge`). */
export function StatusBadge({ status, stage }: { status?: AppointmentStatus; stage?: DoctorStage }) {
  const meta = stage ? DOCTOR_STAGE_META[stage] : STATUS_META[status ?? 'pending'];
  return (
    <View style={[styles.badge, { backgroundColor: meta.bg }]}>
      <View style={[styles.dot, { backgroundColor: meta.color }]} />
      <ThemedText type="smallBold" style={{ color: meta.text, fontSize: 12 }} numberOfLines={1}>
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

/** Section title + optional description and right-side action (web `PageHeader` / section headings). */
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

/** Horizontally scrolling filter pills (web `<Tabs>` with counts). */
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

/** Soft rounded box (slate-50 info box in the web cards). */
export function InfoBox({ children, tone = 'backgroundElement' }: { children: ReactNode; tone?: ThemeColor }) {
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
  return <View style={{ height: StyleSheet.hairlineWidth * 2, backgroundColor: theme.border }} />;
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: 3,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  infoLabel: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  infoValue: { textAlign: 'right', flexShrink: 1 },
  section: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: Spacing.three, flexWrap: 'wrap' },
  sectionText: { flex: 1, minWidth: 200, gap: 2 },
  filterBar: { gap: Spacing.two, paddingVertical: Spacing.one },
  infoBox: { borderRadius: Radius.md, padding: Spacing.three - 4, gap: Spacing.two },
  tile: { borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center' },
});
