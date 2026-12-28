import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MinTouchTarget, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export type AdminIndoorSection =
  | 'overview'
  | 'branches'
  | 'buildings'
  | 'floors'
  | 'rooms'
  | 'editor'
  | 'qr'
  | 'routes'
  | 'versions';

export interface AdminNavItem {
  id: AdminIndoorSection;
  label: string;
  icon: IconName;
  count?: number;
}

export const ADMIN_INDOOR_NAV_ITEMS: Omit<AdminNavItem, 'count'>[] = [
  { id: 'overview', label: 'Tổng quan', icon: 'grid-outline' },
  { id: 'branches', label: 'Chi nhánh', icon: 'location-outline' },
  { id: 'buildings', label: 'Tòa nhà', icon: 'business-outline' },
  { id: 'floors', label: 'Tầng', icon: 'layers-outline' },
  { id: 'rooms', label: 'Phòng', icon: 'medkit-outline' },
  { id: 'editor', label: 'Bản đồ 2D/3D', icon: 'map-outline' },
  { id: 'qr', label: 'QR & Định vị', icon: 'qr-code-outline' },
  { id: 'routes', label: 'Lối đi & Tuyến', icon: 'git-branch-outline' },
  { id: 'versions', label: 'Phiên bản', icon: 'time-outline' },
];

export function parseAdminIndoorSection(raw?: string): AdminIndoorSection {
  if (
    raw === 'overview' ||
    raw === 'branches' ||
    raw === 'buildings' ||
    raw === 'floors' ||
    raw === 'rooms' ||
    raw === 'editor' ||
    raw === 'qr' ||
    raw === 'routes' ||
    raw === 'versions'
  ) {
    return raw;
  }
  // Backward compatibility with previous tab names
  if (raw === 'structure') return 'buildings';
  if (raw === 'edges_qr') return 'qr';
  return 'editor';
}

/**
 * Area A – Compact 9-section Admin Navigation Bar.
 * Renders as a sleek scrollable horizontal pill strip across desktop, tablet and mobile.
 */
export function AdminIndoorNav({
  active,
  counts,
  onSelect,
}: {
  active: AdminIndoorSection;
  counts?: Partial<Record<AdminIndoorSection, number>>;
  onSelect: (id: AdminIndoorSection) => void;
}) {
  const theme = useTheme();

  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}>
        {ADMIN_INDOOR_NAV_ITEMS.map((item) => {
          const isActive = item.id === active;
          const count = counts?.[item.id];
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              onPress={() => onSelect(item.id)}
              style={({ pressed, hovered }) => [
                styles.tab,
                Platform.OS === 'web' && styles.pointer,
                {
                  backgroundColor: isActive
                    ? theme.primary
                    : pressed || (Platform.OS === 'web' && hovered)
                      ? theme.backgroundElement
                      : 'transparent',
                  borderColor: isActive ? theme.primary : 'transparent',
                },
              ]}>
              <Icon
                name={item.icon}
                size={16}
                color={isActive ? 'onPrimary' : 'textSecondary'}
              />
              <ThemedText
                type="smallBold"
                style={{ color: isActive ? theme.onPrimary : theme.text }}
                numberOfLines={1}>
                {item.label}
              </ThemedText>
              {count !== undefined ? (
                <View
                  style={[
                    styles.countPill,
                    {
                      backgroundColor: isActive ? 'rgba(255,255,255,0.22)' : theme.backgroundElement,
                    },
                  ]}>
                  <ThemedText
                    type="caption"
                    style={{
                      color: isActive ? theme.onPrimary : theme.textSecondary,
                      fontWeight: '700',
                    }}>
                    {count}
                  </ThemedText>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderWidth: 1,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    padding: Spacing.xs,
  },
  scrollContent: {
    flexDirection: 'row',
    gap: Spacing.xs,
    alignItems: 'center',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: MinTouchTarget,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: Radius.full,
  },
  pointer: { cursor: 'pointer' },
});
