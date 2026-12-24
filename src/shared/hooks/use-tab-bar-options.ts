import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';

const ICON = 26;

/**
 * Bottom-tab `screenOptions` shared by the three portals. The navigator's default height (49) clips
 * Vietnamese labels, so the height follows the label size and the device's bottom inset.
 */
export function useTabBarOptions() {
  const theme = useTheme();
  const { scale } = useTextScale();
  const { bottom } = useSafeAreaInsets();
  const fontSize = Math.round(12 * scale);
  const lineHeight = Math.round(fontSize * 1.4);
  return {
    tabBarActiveTintColor: theme.primary,
    tabBarInactiveTintColor: theme.textSecondary,
    tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border, height: ICON + lineHeight + 22 + bottom },
    tabBarLabelStyle: { fontSize, lineHeight, fontWeight: '600' as const },
    headerStyle: { backgroundColor: theme.surface },
    headerTintColor: theme.text,
    headerTitleStyle: { fontWeight: '700' as const, fontSize: 19 },
  };
}
