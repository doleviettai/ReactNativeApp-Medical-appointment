/**
 * VietQR bank-transfer code (EMVCo merchant QR with the NAPAS account template). Scanning it in any
 * Vietnamese banking app fills in the account, the amount and the transfer content.
 */

const field = (id: string, value: string) => id + String(value.length).padStart(2, '0') + value;

/** CRC-16/CCITT-FALSE, 4 uppercase hex digits. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function vietQrPayload(input: { bankBin: string; accountNumber: string; amount: number; content: string }): string {
  const receiver = field('00', input.bankBin) + field('01', input.accountNumber);
  const body =
    field('00', '01') + // payload format
    field('01', '12') + // one-time code (fixed amount)
    field('38', field('00', 'A000000727') + field('01', receiver) + field('02', 'QRIBFTTA')) +
    field('53', '704') + // VND
    field('54', String(Math.round(input.amount))) +
    field('58', 'VN') +
    field('62', field('08', input.content)) +
    '6304';
  return body + crc16(body);
}
