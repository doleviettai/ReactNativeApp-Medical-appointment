import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { OfflineProvider } from '@/shared/offline/offline-context';
import { SessionProvider, useSession } from '@/shared/session/session';
import { useColorScheme } from '@/shared/theme/use-color-scheme';
import { useTheme } from '@/shared/theme/use-theme';
import { ToastProvider } from '@/shared/ui/toast';

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const theme = useTheme();
  const base = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
  // Navigator surfaces use the app palette, so a screen that is still loading is not a black page.
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, primary: theme.primary, background: theme.background, card: theme.surface, text: theme.text, border: theme.border },
  };
  return (
    <SafeAreaProvider>
      <ThemeProvider value={navigationTheme}>
        <SessionProvider>
          <OfflineProvider>
            <ToastProvider>
              <RootNavigator />
            </ToastProvider>
          </OfflineProvider>
        </SessionProvider>
        <StatusBar style="auto" />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/**
 * Role-based access (NFR-03): each portal is only reachable by its role, like the web app's
 * server-side `requireRole`. Exactly one root screen is allowed per session state, so when the
 * session changes the navigator falls back to it: the role's portal, or `(auth)` when signed out.
 * Do not add a root `index` that redirects into a guarded screen: the redirect can run before the
 * newly unlocked screen is registered, is then dropped, and leaves a blank page.
 */
function RootNavigator() {
  const { user, restoring } = useSession();
  const theme = useTheme();
  if (restoring) {
    return (
      <View style={[styles.restoring, { backgroundColor: theme.background }]}>
        <ActivityIndicator size="large" color={theme.primary} accessibilityLabel="Đang mở ứng dụng" />
      </View>
    );
  }
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={user?.role === 'patient'}>
        <Stack.Screen name="client" />
      </Stack.Protected>
      <Stack.Protected guard={user?.role === 'doctor'}>
        <Stack.Screen name="doctor" />
      </Stack.Protected>
      <Stack.Protected guard={user?.role === 'admin'}>
        <Stack.Screen name="admin" />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({
  restoring: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
