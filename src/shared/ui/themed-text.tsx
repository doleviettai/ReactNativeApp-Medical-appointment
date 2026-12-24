import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';

import { Fonts, type ThemeColor } from '@/shared/theme/theme';
import { useTextScale } from '@/shared/theme/text-scale';
import { useTheme } from '@/shared/theme/use-theme';

export type TextVariant =
  | 'default'
  | 'title'
  | 'subtitle'
  | 'heading'
  | 'label'
  | 'small'
  | 'smallBold'
  | 'caption'
  | 'link'
  | 'number';

export type ThemedTextProps = TextProps & {
  type?: TextVariant;
  themeColor?: ThemeColor;
};

export function ThemedText({ style, type = 'default', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();
  const { scale } = useTextScale();
  const color = theme[themeColor ?? (type === 'link' ? 'primary' : 'text')];
  if (scale === 1) return <Text style={[{ color }, styles.base, styles[type], style]} {...rest} />;
  // Scale the final size so local overrides (e.g. `fontSize: 12`) grow too.
  const flat: TextStyle = StyleSheet.flatten([styles.base, styles[type], style]) ?? {};
  const scaled = {
    fontSize: (flat.fontSize ?? 15) * scale,
    lineHeight: flat.lineHeight ? flat.lineHeight * scale : undefined,
  };
  return <Text style={[{ color }, flat, scaled]} {...rest} />;
}

const styles = StyleSheet.create({
  base: { fontFamily: Fonts.sans },
  default: { fontSize: 15, lineHeight: 22 },
  title: { fontSize: 26, lineHeight: 32, fontWeight: '800' },
  subtitle: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 19 },
  smallBold: { fontSize: 13, lineHeight: 19, fontWeight: '700' },
  caption: { fontSize: 11, lineHeight: 15, fontWeight: '600', letterSpacing: 0.5, textTransform: 'uppercase' },
  link: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
  number: { fontSize: 24, lineHeight: 30, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
