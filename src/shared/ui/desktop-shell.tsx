import { router, usePathname, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export type SidebarNavItem = {
  href: Href;
  /** Pathname prefix or exact path to highlight as active. */
  match: string;
  exact?: boolean;
  label: string;
  icon: IconName;
  badge?: number;
};

type DesktopShellProps = {
  portalLabel: string;
  items: SidebarNavItem[];
  children: ReactNode;
};

/**
 * Persistent left Sidebar + clean Top Header for Desktop Web (>= 1024px).
 * On iOS, Android, and Mobile/Tablet viewports (< 1024px), renders `children` directly
 * so native Bottom Tabs and Stack headers remain 100% intact.
 */
export function DesktopShell({ portalLabel, items, children }: DesktopShellProps) {
  const { isDesktopWeb } = useResponsiveLayout();
  const theme = useTheme();
  const pathname = usePathname();
  const { user, signOut } = useSession();

  if (!isDesktopWeb) {
    return <>{children}</>;
  }

  const isActive = (item: SidebarNavItem) => {
    if (item.exact) return pathname === item.match || pathname === `${item.match}/`;
    return pathname === item.match || pathname.startsWith(`${item.match}/`);
  };

  const activeItem = items.find(isActive);

  return (
    <View style={[styles.shell, { backgroundColor: theme.background }]}>
      {/* Fixed Left Sidebar */}
      <View style={[styles.sidebar, { backgroundColor: theme.surface, borderRightColor: theme.border }]}>
        <View style={[styles.brand, { borderBottomColor: theme.borderSubtle }]}>
          <View style={[styles.brandMark, { backgroundColor: theme.primary }]}>
            <Icon name="medkit" size={20} color="onPrimary" />
          </View>
          <View style={styles.flex}>
            <ThemedText type="heading">ClinicCare</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              {portalLabel}
            </ThemedText>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.navList} showsVerticalScrollIndicator={false}>
          {items.map((item) => {
            const active = isActive(item);
            return (
              <Pressable
                key={item.match}
                accessibilityRole="link"
                accessibilityState={{ selected: active }}
                onPress={() => router.navigate(item.href)}
                style={({ pressed, hovered }) => [
                  styles.navItem,
                  Platform.OS === 'web' && styles.pointer,
                  active && { backgroundColor: theme.primarySoft },
                  !active && hovered && { backgroundColor: theme.surfaceSubtle },
                  pressed && { opacity: 0.85 },
                ]}>
                <Icon name={item.icon} size={20} color={active ? 'primary' : 'textSecondary'} />
                <ThemedText
                  type={active ? 'label' : 'default'}
                  themeColor={active ? 'primary' : 'textSecondary'}
                  style={styles.flex}
                  numberOfLines={1}>
                  {item.label}
                </ThemedText>
                {item.badge && item.badge > 0 ? (
                  <View style={[styles.badge, { backgroundColor: theme.warningSoft }]}>
                    <ThemedText type="caption" themeColor="warningText" style={styles.badgeText}>
                      {item.badge}
                    </ThemedText>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {user ? (
          <View style={[styles.footer, { borderTopColor: theme.borderSubtle }]}>
            <View style={styles.userRow}>
              <Avatar name={user.full_name} size={36} />
              <View style={styles.flex}>
                <ThemedText type="smallBold" numberOfLines={1}>
                  {user.full_name}
                </ThemedText>
                <ThemedText type="caption" themeColor="textTertiary" numberOfLines={1}>
                  {user.email}
                </ThemedText>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đăng xuất"
              onPress={signOut}
              style={({ pressed, hovered }) => [
                styles.signOutBtn,
                Platform.OS === 'web' && styles.pointer,
                { borderColor: theme.border, backgroundColor: hovered ? theme.dangerSoft : theme.surface },
                pressed && { opacity: 0.85 },
              ]}>
              <Icon name="log-out-outline" size={16} color="danger" />
              <ThemedText type="smallBold" themeColor="danger">
                Đăng xuất
              </ThemedText>
            </Pressable>
          </View>
        ) : null}
      </View>

      {/* Main Content Area */}
      <View style={styles.main}>
        <View style={[styles.topBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <ThemedText type="subtitle" numberOfLines={1}>
            {activeItem?.label ?? portalLabel}
          </ThemedText>
          <ThemedText type="caption" themeColor="textTertiary">
            {portalLabel}
          </ThemedText>
        </View>
        <View style={styles.contentHost}>{children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, flexDirection: 'row' },
  sidebar: {
    width: 272,
    borderRightWidth: 1,
    justifyContent: 'space-between',
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    height: 64,
    borderBottomWidth: 1,
  },
  brandMark: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navList: {
    padding: Spacing.md,
    gap: Spacing.xs,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 44,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  badge: {
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    minWidth: 24,
    alignItems: 'center',
  },
  badgeText: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  footer: {
    padding: Spacing.md,
    gap: Spacing.sm,
    borderTopWidth: 1,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    minHeight: 40,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  main: { flex: 1, minWidth: 0 },
  topBar: {
    height: 64,
    borderBottomWidth: 1,
    paddingHorizontal: Spacing.xxxl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  contentHost: { flex: 1 },
  flex: { flex: 1 },
  pointer: { cursor: 'pointer' },
});
