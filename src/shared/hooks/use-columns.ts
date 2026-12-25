import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';

/**
 * Responsive column count:
 * - Mobile (< 768px): 1 column
 * - Tablet (768px – 1023px): 2 columns
 * - Desktop (>= 1024px): `max` columns (2 or 3)
 */
export function useColumns(max: 2 | 3 = 2): 1 | 2 | 3 {
  const { isMobile, isDesktop } = useResponsiveLayout();
  if (isMobile) return 1;
  if (isDesktop && max === 3) return 3;
  return 2;
}
