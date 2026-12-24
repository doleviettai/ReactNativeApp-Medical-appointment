import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

import type { ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

type IconProps = {
  name: IconName;
  size?: number;
  /** Theme token, or a raw color via `rawColor`. */
  color?: ThemeColor;
  rawColor?: ColorValue | null;
};

/** Cross-platform icon (Ionicons). Replaces lucide-react from the web app. */
export function Icon({ name, size = 18, color = 'textSecondary', rawColor }: IconProps) {
  const theme = useTheme();
  return <Ionicons name={name} size={size} color={(rawColor ?? theme[color]) as string} />;
}
