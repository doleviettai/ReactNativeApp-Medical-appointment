import { PixelRatio, StyleSheet, View } from 'react-native';

import { Radius } from '@/shared/theme/theme';

/** Scanners need dark on white with a white margin of 4 modules, in dark mode too. */
const DARK = '#0F172A';
const LIGHT = '#FFFFFF';
const QUIET_ZONE = 4;

/** Groups equal neighbours so a row needs far fewer views than it has modules. */
function runs(row: readonly boolean[]) {
  const out: { dark: boolean; length: number }[] = [];
  for (const dark of row) {
    const last = out[out.length - 1];
    if (last?.dark === dark) last.length++;
    else out.push({ dark, length: 1 });
  }
  return out;
}

/** Module size in whole points that fits `width`, margin included. */
export const qrCellSize = (cells: readonly unknown[], width: number) =>
  Math.max(3, Math.floor(width / (cells.length + QUIET_ZONE * 2)));

/** Draws the modules from `encodeQr` with plain views (iOS, Android, web). */
export function QrCode({ cells, cellSize = 4, label }: { cells: readonly (readonly boolean[])[]; cellSize?: number; label: string }) {
  // Whole physical pixels: fractional rows leave hairline gaps on screens with a density such as 2.625.
  const size = Math.floor(cellSize * PixelRatio.get()) / PixelRatio.get();
  return (
    <View style={[styles.frame, { padding: size * QUIET_ZONE }]} accessible accessibilityRole="image" accessibilityLabel={label}>
      {cells.map((row, r) => (
        <View key={r} style={styles.row}>
          {runs(row).map((run, i) => (
            <View key={i} style={{ width: run.length * size, height: size, backgroundColor: run.dark ? DARK : LIGHT }} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { backgroundColor: LIGHT, borderRadius: Radius.sm, alignSelf: 'center' },
  row: { flexDirection: 'row' },
});
