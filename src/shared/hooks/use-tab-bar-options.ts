import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';

const ICON = 24;

/**
 * Bottom-tab `screenOptions` shared by the three portals.
 * - On Mobile / Tablet / Native App: renders native Bottom Tab with Safe Area bottom inset.
 * - On Desktop Web (>= 1024px): hides Bottom Tab and native tab header so DesktopShell Sidebar takes over.
 */
export function useTabBarOptions() {
  const theme = useTheme();
  const { scale } = useTextScale();
  const { bottom } = useSafeAreaInsets();
  const { isDesktopWeb } = useResponsiveLayout();
  const fontSize = Math.round(12 * scale);
  const lineHeight = Math.round(fontSize * 1.35);

  if (isDesktopWeb) {
    return {
      headerShown: false,
      tabBarStyle: { display: 'none' as const },
    };
  }

  return {
    tabBarActiveTintColor: theme.primary,
    tabBarInactiveTintColor: theme.textTertiary,
    tabBarStyle: {
      backgroundColor: theme.surface,
      borderTopColor: theme.border,
      borderTopWidth: 1,
      height: ICON + lineHeight + 24 + bottom,
      paddingTop: 4,
    },
    tabBarLabelStyle: { fontSize, lineHeight, fontWeight: '600' as const },
    headerStyle: { backgroundColor: theme.surface },
    headerShadowVisible: false,
    headerTintColor: theme.text,
    headerTitleStyle: { fontWeight: '700' as const, fontSize: 18 },
  };
}
