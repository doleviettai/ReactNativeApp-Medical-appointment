import { useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { qrToDataUri } from '@/core/utils/png';
import { Radius } from '@/shared/theme/theme';

/** Scanners need pure black on pure white with a 4-module quiet zone in both light and dark mode. */
const LIGHT = '#FFFFFF';
const QUIET_ZONE = 4;

/** Module size in whole points that fits `width`, margin included. */
export const qrCellSize = (cells: readonly unknown[], width: number) =>
  Math.max(4, Math.floor(width / (cells.length + QUIET_ZONE * 2)));

/**
 * Draws the modules from `encodeQr` as a lossless black-and-white PNG data URI.
 * Eliminates subpixel hairline gaps on high-DPI Android/iOS screens and Web browsers
 * (Chrome, Safari, Cốc Cốc) so phone cameras scan reliably every time.
 */
export function QrCode({
  cells,
  cellSize = 5,
  label,
}: {
  cells: readonly (readonly boolean[])[];
  cellSize?: number;
  label: string;
}) {
  const effectiveCell = Math.max(4, Math.round(cellSize));
  const totalModules = cells.length + QUIET_ZONE * 2;
  const displaySize = Math.max(168, totalModules * effectiveCell);

  const uri = useMemo(() => {
    if (!cells.length) return '';
    return qrToDataUri(cells, 8, QUIET_ZONE);
  }, [cells]);

  if (!uri) return null;

  return (
    <View
      style={styles.frame}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}>
      <Image
        source={{ uri }}
        style={{ width: displaySize, height: displaySize }}
        resizeMode="contain"
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: LIGHT,
    borderRadius: Radius.sm,
    alignSelf: 'center',
    overflow: 'hidden',
  },
});
