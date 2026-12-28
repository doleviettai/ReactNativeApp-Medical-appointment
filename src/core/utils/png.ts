/** Writes a QR code as a black-and-white PNG (uncompressed), so it can be saved without a drawing library. */

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const u32 = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];

function chunk(type: string, data: readonly number[]): number[] {
  const body = [...Array.from(type, (c) => c.charCodeAt(0)), ...data];
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
  return [...u32(data.length), ...body, ...u32((crc ^ 0xffffffff) >>> 0)];
}

/** zlib stream made of stored blocks. */
function store(raw: readonly number[]): number[] {
  const out = [0x78, 0x01];
  for (let at = 0; at < raw.length; at += 65535) {
    const part = raw.slice(at, at + 65535);
    const last = at + part.length >= raw.length ? 1 : 0;
    out.push(last, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255);
    for (const byte of part) out.push(byte);
  }
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return [...out, ...u32(((b << 16) | a) >>> 0)];
}

/** `cells`: dark modules without the quiet zone. */
export function qrToPng(cells: readonly (readonly boolean[])[], pixelsPerCell = 12, quietZone = 4): Uint8Array {
  const size = (cells.length + quietZone * 2) * pixelsPerCell;
  const raw: number[] = [];
  for (let y = 0; y < size; y++) {
    raw.push(0); // no filter
    const row = cells[Math.floor(y / pixelsPerCell) - quietZone];
    for (let x = 0; x < size; x += 8) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const dark = row?.[Math.floor((x + bit) / pixelsPerCell) - quietZone];
        byte = (byte << 1) | (dark ? 0 : 1);
      }
      raw.push(byte);
    }
  }
  return Uint8Array.from([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk('IHDR', [...u32(size), ...u32(size), 1, 0, 0, 0, 0]),
    ...chunk('IDAT', store(raw)),
    ...chunk('IEND', []),
  ]);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Pure-TS base64 encoder (R5: no Buffer/btoa dependency). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63];
    out += B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

/** Encodes a QR matrix as a crisp black-on-white `data:image/png;base64,...` URI for lossless rendering. */
export function qrToDataUri(cells: readonly (readonly boolean[])[], pixelsPerCell = 8, quietZone = 4): string {
  return `data:image/png;base64,${bytesToBase64(qrToPng(cells, pixelsPerCell, quietZone))}`;
}
