import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';

import { Fonts, Typography, type ThemeColor } from '@/shared/theme/theme';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';

export type TextVariant = keyof typeof Typography;

export type ThemedTextProps = TextProps & {
  type?: TextVariant;
  themeColor?: ThemeColor;
};

export function ThemedText({ style, type = 'default', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();
  const { scale } = useTextScale();
  const color = theme[themeColor ?? (type === 'link' ? 'primary' : 'text')];
  if (scale === 1) return <Text style={[{ color }, styles.base, Typography[type], style]} {...rest} />;
  // Scale the final size so local overrides (e.g. `fontSize: 12`) grow too.
  const flat: TextStyle = StyleSheet.flatten([styles.base, Typography[type], style]) ?? {};
  const scaled = {
    fontSize: (flat.fontSize ?? 15) * scale,
    lineHeight: flat.lineHeight ? flat.lineHeight * scale : undefined,
  };
  return <Text style={[{ color }, flat, scaled]} {...rest} />;
}

const styles = StyleSheet.create({
  base: { fontFamily: Fonts.sans },
});
