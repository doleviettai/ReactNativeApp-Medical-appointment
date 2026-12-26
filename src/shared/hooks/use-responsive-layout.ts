import { Platform, useWindowDimensions } from 'react-native';

import { Breakpoints, MaxContentWidth, Spacing } from '@/shared/theme/theme';

export type ResponsiveLayout = {
  width: number;
  height: number;
  /** Mobile phone viewport (< 768px). */
  isMobile: boolean;
  /** Tablet viewport (768px – 1023px). */
  isTablet: boolean;
  /** Desktop viewport (>= 1024px). */
  isDesktop: boolean;
  /** Running on Web platform. */
  isWeb: boolean;
  /** Running on Desktop Web (>= 1024px) — uses left Sidebar instead of Bottom Tab. */
  isDesktopWeb: boolean;
  /** Standard horizontal page padding: 16px on Mobile, 24px on Tablet/Desktop. */
  horizontalPadding: number;
  /** Recommended card grid columns: 1 (mobile), 2 (tablet), 3 (desktop). */
  gridColumns: 1 | 2 | 3;
  /** Centered max content width on wide screens (1240px). */
  maxContentWidth: number;
};

/**
 * Single source of truth for responsive breakpoints across iOS, Android, and Web.
 * Always uses `useWindowDimensions()` (never static `Dimensions.get()`).
 */
export function useResponsiveLayout(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const isMobile = width < Breakpoints.tablet;
  const isDesktop = width >= Breakpoints.desktop;
  const isTablet = !isMobile && !isDesktop;
  const isDesktopWeb = isWeb && isDesktop;
  const horizontalPadding = width >= 1280 ? Spacing.xxxl : isMobile ? Spacing.lg : Spacing.xxl;
  const gridColumns: 1 | 2 | 3 = isDesktop ? 3 : isTablet ? 2 : 1;

  return {
    width,
    height,
    isMobile,
    isTablet,
    isDesktop,
    isWeb,
    isDesktopWeb,
    horizontalPadding,
    gridColumns,
    maxContentWidth: MaxContentWidth,
  };
}
