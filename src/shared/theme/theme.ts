/**
 * Design tokens shared by every platform (iOS / Android / Web).
 * Palette ported from the ClinicCare web app (globals.css @theme): primary #2563eb, accent #14b8a6,
 * page #f8fafc, line #e2e8f0, ink #0f172a, muted #64748b.
 * Styling is done with `StyleSheet.create` — no CSS files, no className.
 */
import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#0F172A',
    textSecondary: '#64748B',
    textTertiary: '#94A3B8',
    background: '#F8FAFC',
    surface: '#FFFFFF',
    backgroundElement: '#F1F5F9',
    backgroundSelected: '#E2E8F0',
    border: '#E2E8F0',
    primary: '#2563EB',
    primaryDark: '#1E3A8A',
    primarySoft: '#EFF6FF',
    onPrimary: '#FFFFFF',
    accent: '#14B8A6',
    success: '#059669',
    successSoft: '#ECFDF5',
    warning: '#D97706',
    warningSoft: '#FFFBEB',
    danger: '#DC2626',
    dangerSoft: '#FEF2F2',
    purple: '#7C3AED',
    purpleSoft: '#F5F3FF',
    overlay: 'rgba(15, 23, 42, 0.45)',
  },
  dark: {
    text: '#F1F5F9',
    textSecondary: '#94A3B8',
    textTertiary: '#64748B',
    background: '#0B1120',
    surface: '#111827',
    backgroundElement: '#1E293B',
    backgroundSelected: '#334155',
    border: '#1F2937',
    primary: '#3B82F6',
    primaryDark: '#93C5FD',
    primarySoft: '#172554',
    onPrimary: '#FFFFFF',
    accent: '#2DD4BF',
    success: '#34D399',
    successSoft: '#064E3B',
    warning: '#FBBF24',
    warningSoft: '#451A03',
    danger: '#F87171',
    dangerSoft: '#450A0A',
    purple: '#A78BFA',
    purpleSoft: '#2E1065',
    overlay: 'rgba(0, 0, 0, 0.6)',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
export type Theme = { [K in ThemeColor]: string };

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

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { sm: 8, md: 12, lg: 16, xl: 24, full: 999 } as const;

/** Keeps content readable on tablets and desktop web. */
export const MaxContentWidth = 960;

/** Width from which lists switch to 2 columns (tablet / desktop web). */
export const WideBreakpoint = 760;
