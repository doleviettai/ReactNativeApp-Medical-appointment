import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MinTouchTarget, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';

/** Brand header + login/register tabs + form card (web `AuthFrame` + `AuthForm` chrome). `recover` has no tabs. */
export function AuthLayout({
  mode,
  title,
  description,
  children,
}: {
  mode: 'login' | 'register' | 'recover';
  title: string;
  description: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Screen edges={['top', 'bottom', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <View style={[styles.logo, { backgroundColor: theme.primary }]}>
            <Icon name="medical" size={26} color="onPrimary" />
          </View>
          <View>
            <ThemedText type="subtitle">ClinicCare</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Đặt lịch khám thông minh
            </ThemedText>
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {mode === 'recover' ? null : (
            <View style={[styles.tabs, { backgroundColor: theme.backgroundElement }]} accessibilityRole="tablist">
              <AuthTab href="/login" label="Đăng nhập" active={mode === 'login'} />
              <AuthTab href="/register" label="Đăng ký" active={mode === 'register'} />
            </View>
          )}
          <View style={styles.heading}>
            <ThemedText type="title">{title}</ThemedText>
            <ThemedText themeColor="textSecondary">{description}</ThemedText>
          </View>
          {children}
        </View>
      </ScrollView>
    </Screen>
  );
}

function AuthTab({ href, label, active }: { href: '/login' | '/register'; label: string; active: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={() => !active && router.replace(href)}
      style={({ pressed, hovered }) => [
        styles.tab,
        Platform.OS === 'web' && !active && styles.pointer,
        active && { backgroundColor: theme.surface, boxShadow: '0 1px 3px rgba(15,23,42,0.12)' },
        !active && Platform.OS === 'web' && hovered && { backgroundColor: theme.surfaceSubtle },
        pressed && { opacity: 0.85 },
      ]}>
      <ThemedText type="label" themeColor={active ? 'primary' : 'textSecondary'}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, justifyContent: 'center', padding: Spacing.lg, gap: Spacing.xxl, alignItems: 'center' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, alignSelf: 'stretch', maxWidth: 480, width: '100%', marginHorizontal: 'auto' },
  logo: { width: 48, height: 48, borderRadius: Radius.md, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxWidth: 480, borderRadius: Radius.md, borderCurve: 'continuous', borderWidth: 1, padding: Spacing.xxl, gap: Spacing.xxl },
  tabs: { flexDirection: 'row', borderRadius: Radius.sm, padding: Spacing.xs, gap: Spacing.xs },
  tab: { flex: 1, minHeight: MinTouchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.sm },
  heading: { gap: Spacing.xs },
  pointer: { cursor: 'pointer' },
});
