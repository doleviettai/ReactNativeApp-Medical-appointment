import { router, usePathname, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Avatar } from '@/shared/ui/avatar';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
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
 * Persistent left Sidebar + clean Top Header for Desktop viewports (>= 1024px).
 * On Mobile & Tablet viewports (< 1024px, including mobile web), renders `children` directly
 * so Bottom Tabs and Stack headers remain active.
 */
export function DesktopShell({ portalLabel, items, children }: DesktopShellProps) {
  const { isDesktop, isWeb } = useResponsiveLayout();
  const theme = useTheme();
  const pathname = usePathname();
  const { user, signOut } = useSession();
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  if (!isDesktop) {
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
                  isWeb && styles.pointer,
                  active && { backgroundColor: theme.primarySoft },
                  !active && isWeb && hovered && { backgroundColor: theme.surfaceSubtle },
                  pressed && { opacity: 0.85 },
                ]}>
                <Icon name={item.icon} size={20} color={active ? 'primary' : 'textSecondary'} />
                <ThemedText
                  type={active ? 'label' : 'small'}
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
                <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                  {user.email}
                </ThemedText>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đăng xuất"
              onPress={() => setConfirmSignOut(true)}
              style={({ pressed, hovered }) => [
                styles.signOutBtn,
                isWeb && styles.pointer,
                { borderColor: theme.border, backgroundColor: isWeb && hovered ? theme.dangerSoft : theme.surface },
                pressed && { opacity: 0.85 },
              ]}>
              <Icon name="log-out-outline" size={16} color="dangerText" />
              <ThemedText type="smallBold" themeColor="dangerText">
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
          <ThemedText type="caption" themeColor="textSecondary">
            {portalLabel}
          </ThemedText>
        </View>
        <View style={styles.contentHost}>{children}</View>
      </View>

      <ConfirmDialog
        open={confirmSignOut}
        title="Đăng xuất?"
        message="Bạn sẽ cần đăng nhập lại để tiếp tục sử dụng ClinicCare."
        confirmLabel="Đăng xuất"
        tone="danger"
        onClose={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          signOut();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, flexDirection: 'row' },
  sidebar: {
    width: 248,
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
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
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
    borderRadius: Radius.sm,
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
    minHeight: 44,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  main: { flex: 1, minWidth: 0 },
  topBar: {
    height: 64,
    borderBottomWidth: 1,
    paddingHorizontal: Spacing.xxl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  contentHost: { flex: 1, minWidth: 0 },
  flex: { flex: 1, minWidth: 0 },
  pointer: { cursor: 'pointer' },
});
