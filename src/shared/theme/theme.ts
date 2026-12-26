/**
 * Design tokens shared by every platform (iOS / Android / Web).
 * Calm, modern medical palette: clinical teal-blue on airy cool white,
 * 4px/8px spacing grid, continuous soft corners, and subtle border-led surfaces (no harsh shadows).
 * Styling is done with `StyleSheet.create` — no CSS files, no className (R4, R12).
 */
import { Platform, type TextStyle } from 'react-native';

export const Colors = {
  light: {
    // Ink & Typography (WCAG AA >= 4.5:1 on surface & background)
    text: '#0F2430',
    textSecondary: '#4B6473',
    textTertiary: '#5B7280',

    // Airy Surfaces & Hairlines
    background: '#F6F9FB',
    surface: '#FFFFFF',
    surfaceSubtle: '#F0F5F8',
    backgroundElement: '#EDF3F7',
    backgroundSelected: '#DFECF3',
    border: '#E2EBF0',
    borderSubtle: '#EEF4F7',

    // Brand — Calm Clinical Teal
    primary: '#0B7A75',
    primaryDark: '#075955',
    primarySoft: '#E6F4F3',
    onPrimary: '#FFFFFF',

    // Secondary Clinical Accent — Medical Sky
    accent: '#0284C7',
    accentSoft: '#E6F4FE',

    // Semantic Status Tokens (light/dark adaptive)
    success: '#0E8A5F',
    successSoft: '#E7F7F0',
    successText: '#0A6646',

    warning: '#C97A10',
    warningSoft: '#FEF5E7',
    warningText: '#945706',

    danger: '#C93B3B',
    dangerSoft: '#FDECEC',
    dangerText: '#9E2626',

    info: '#0284C7',
    infoSoft: '#E6F4FE',
    infoText: '#0369A1',

    purple: '#6D4AC4',
    purpleSoft: '#F1ECFC',
    purpleText: '#5333A3',

    neutral: '#5A6F7D',
    neutralSoft: '#EEF3F6',
    neutralText: '#3E525F',

    overlay: 'rgba(15, 36, 48, 0.42)',
  },
  dark: {
    // Ink & Typography
    text: '#EDF4F7',
    textSecondary: '#9CB2BF',
    textTertiary: '#8EA5B3',

    // Deep Calm Slate Surfaces
    background: '#0A1318',
    surface: '#111E26',
    surfaceSubtle: '#162630',
    backgroundElement: '#1B2D38',
    backgroundSelected: '#253D4B',
    border: '#213542',
    borderSubtle: '#182832',

    // Brand — Luminous Clinical Teal
    primary: '#26B0A8',
    primaryDark: '#5ED4CD',
    primarySoft: '#0E3333',
    onPrimary: '#061A19',

    // Secondary Clinical Accent
    accent: '#38BDF8',
    accentSoft: '#0C2D42',

    // Semantic Status Tokens
    success: '#34D399',
    successSoft: '#0A3327',
    successText: '#6EE7B7',

    warning: '#FBBF24',
    warningSoft: '#3B2808',
    warningText: '#FCD34D',

    danger: '#F87171',
    dangerSoft: '#3B1215',
    dangerText: '#FCA5A5',

    info: '#38BDF8',
    infoSoft: '#0C2D42',
    infoText: '#7DD3FC',

    purple: '#A78BFA',
    purpleSoft: '#251749',
    purpleText: '#C4B5FD',

    neutral: '#94A3B8',
    neutralSoft: '#1E2D38',
    neutralText: '#CBD5E1',

    overlay: 'rgba(0, 0, 0, 0.62)',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
export type Theme = { [K in ThemeColor]: string };

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'purple' | 'neutral';

export function statusPalette(theme: Theme, tone: StatusTone) {
  switch (tone) {
    case 'success':
      return { dot: theme.success, bg: theme.successSoft, text: theme.successText };
    case 'warning':
      return { dot: theme.warning, bg: theme.warningSoft, text: theme.warningText };
    case 'danger':
      return { dot: theme.danger, bg: theme.dangerSoft, text: theme.dangerText };
    case 'info':
      return { dot: theme.info, bg: theme.infoSoft, text: theme.infoText };
    case 'purple':
      return { dot: theme.purple, bg: theme.purpleSoft, text: theme.purpleText };
    case 'neutral':
    default:
      return { dot: theme.neutral, bg: theme.neutralSoft, text: theme.neutralText };
  }
}

export const Fonts = Platform.select({
  ios: { sans: 'system-ui', serif: 'ui-serif', rounded: 'ui-rounded', mono: 'ui-monospace' },
  web: {
    sans: '"Be Vietnam Pro", Inter, ui-sans-serif, system-ui, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    rounded: 'ui-rounded, sans-serif',
    mono: 'ui-monospace, Menlo, Consolas, monospace',
  },
  default: { sans: 'normal', serif: 'serif', rounded: 'normal', mono: 'monospace' },
});

/** 4px / 8px spacing grid (legacy numeric keys preserved for staff portals). */
export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 999,
} as const;

/** Minimal hairline elevation — no heavy/harsh shadows. */
export const Shadows = {
  none: 'none',
  subtle: '0 1px 2px rgba(15, 36, 48, 0.04)',
} as const;

/** Clear typographic ramp (24 / 18 / 16 / 14 / 12, tabular numerals for times/prices). */
export const Typography = {
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700', letterSpacing: -0.3 },
  subtitle: { fontSize: 18, lineHeight: 26, fontWeight: '700', letterSpacing: -0.2 },
  heading: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  default: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  smallBold: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  link: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  number: { fontSize: 24, lineHeight: 30, fontWeight: '700', fontVariant: ['tabular-nums'] },
} as const satisfies Record<string, TextStyle>;

/** Responsive breakpoints (synced with useResponsiveLayout). */
export const Breakpoints = {
  tablet: 768,
  desktop: 1024,
} as const;

/** Minimum interactive touch target on iOS, Android and Web (HIG / Material / R13). */
export const MinTouchTarget = 44;

/** Keeps desktop content bounded (1200px) and centered without over-stretching. */
export const MaxContentWidth = 1200;

/** Keeps single-column forms crisp and readable (640px max). */
export const MaxFormWidth = 640;

/** Width from which lists switch to 2 columns (tablet / desktop web). */
export const WideBreakpoint = Breakpoints.tablet;
