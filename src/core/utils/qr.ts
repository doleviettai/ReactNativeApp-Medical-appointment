/**
 * Small QR Code encoder (ISO/IEC 18004, alphanumeric or byte mode, versions 1-5, one error-correction
 * block). Enough for check-in tokens (106 bytes) and bank-transfer codes (154 characters of 0-9 A-Z and
 * ` $%*+-./:`) without adding a package.
 */

/** [version, error level bits, data codewords, error-correction codewords] */
const SIZES = [
  [1, 0b00, 16, 10],
  [2, 0b00, 28, 16],
  [3, 0b00, 44, 26],
  [4, 0b01, 80, 20],
  [5, 0b01, 108, 26],
] as const;

const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x = x << 1;
  if (x & 0x100) x ^= 0x11d;
}
const multiply = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function errorCorrection(data: readonly number[], count: number): number[] {
  let generator = [1];
  for (let i = 0; i < count; i++) {
    const next = Array<number>(generator.length + 1).fill(0);
    generator.forEach((g, j) => {
      next[j] ^= g;
      next[j + 1] ^= multiply(g, EXP[i]);
    });
    generator = next;
  }
  const rest = [...data, ...Array<number>(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i];
    generator.forEach((g, j) => (rest[i + j] ^= multiply(g, factor)));
  }
  return rest.slice(data.length);
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Lower is easier to scan (long runs, 2×2 blocks, finder look-alikes, dark/light balance). */
function penalty(m: readonly boolean[][]): number {
  const n = m.length;
  let score = 0;
  let dark = 0;
  const lines = [...m, ...m.map((_, c) => m.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    const bits = line.map((v) => (v ? '1' : '0')).join('');
    for (let i = 0; i + 11 <= n; i++) {
      const part = bits.slice(i, i + 11);
      if (part === '10111010000' || part === '00001011101') score += 40;
    }
  }
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) dark++;
      if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark / (n * n)) * 100 - 50) / 5) * 10;
}

function utf8(text: string): number[] {
  return Array.from(encodeURIComponent(text).matchAll(/%([0-9A-F]{2})|(.)/g), (m) => (m[1] ? parseInt(m[1], 16) : m[2].charCodeAt(0)));
}

const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** Mode, length and content as bits. */
function segment(text: string): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  const values = Array.from(text, (char) => ALPHANUMERIC.indexOf(char));
  if (!values.includes(-1)) {
    push(0b0010, 4);
    push(values.length, 9);
    for (let i = 0; i < values.length; i += 2) {
      if (i + 1 < values.length) push(values[i] * 45 + values[i + 1], 11);
      else push(values[i], 6);
    }
    return bits;
  }
  const bytes = utf8(text);
  push(0b0100, 4);
  push(bytes.length, 8);
  bytes.forEach((b) => push(b, 8));
  return bits;
}

/** Dark modules of the QR code for `text`, without the quiet zone. Null when the text is too long. */
export function encodeQr(text: string): boolean[][] | null {
  const bits = segment(text);
  const spec = SIZES.find(([, , data]) => bits.length <= data * 8);
  if (!spec) return null;
  const [version, level, dataCount, eccCount] = spec;

  // Terminator (up to 4 zero bits), then zeros up to a whole byte.
  for (let i = 0; i < 4 && bits.length < dataCount * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let i = 0; data.length < dataCount; i++) data.push(i % 2 ? 0x11 : 0xec);
  const codewords = [...data, ...errorCorrection(data, eccCount)];

  const n = 17 + version * 4;
  const grid = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const fixed = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark;
    fixed[r][c] = true;
  };
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [r0, c0] of [[3, 3], [3, n - 4], [n - 4, 3]]) {
    for (let r = -4; r <= 4; r++) {
      for (let c = -4; c <= 4; c++) {
        const ring = Math.max(Math.abs(r), Math.abs(c));
        set(r0 + r, c0 + c, ring !== 2 && ring !== 4);
      }
    }
  }
  if (version > 1) {
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) set(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    }
  }
  const setFormat = (mask: number) => {
    const value = (level << 3) | mask;
    let rest = value;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
    const format = ((value << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((format >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
    set(7, 8, bit(6));
    set(8, 8, bit(7));
    set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i));
    set(n - 8, 8, true);
  };
  setFormat(0);

  let index = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const upward = ((right + 1) & 2) === 0;
      const r = upward ? n - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (fixed[r][c] || index >= codewords.length * 8) continue;
        grid[r][c] = ((codewords[index >> 3] >> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
  }

  let best: { score: number; grid: boolean[][] } | null = null;
  for (let mask = 0; mask < MASKS.length; mask++) {
    setFormat(mask);
    const candidate = grid.map((row, r) => row.map((dark, c) => (fixed[r][c] ? dark : dark !== MASKS[mask](r, c))));
    const score = penalty(candidate);
    if (!best || score < best.score) best = { score, grid: candidate };
  }
  return best?.grid ?? null;
}
