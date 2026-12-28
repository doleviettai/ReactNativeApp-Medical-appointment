import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { crc16, vietQrPayload } from '../src/core/utils/viet-qr';

/** Reads `id + length + value` fields the way a banking app does. */
function read(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (let i = 0; i < text.length; ) {
    const size = Number(text.slice(i + 2, i + 4));
    assert.ok(Number.isInteger(size) && i + 4 + size <= text.length, `broken field at ${i}: ${text}`);
    fields[text.slice(i, i + 2)] = text.slice(i + 4, i + 4 + size);
    i += 4 + size;
  }
  return fields;
}

describe('VietQR code', () => {
  it('uses the CRC-16/CCITT-FALSE checksum', () => {
    assert.equal(crc16('123456789'), '29B1'); // published check value
    assert.equal(crc16('').length, 4);
  });

  it('sends the money to the right account, with the right amount and content', () => {
    for (const input of [
      { bankBin: '970422', accountNumber: '0123456789', amount: 250_000, content: 'CC000125' },
      // Virtual accounts may hold letters; the longest account the settings screen accepts.
      { bankBin: '970418', accountNumber: '96247SEPAY123456789', amount: 1_000_000_000, content: 'CC1234567' },
      { bankBin: '970452', accountNumber: '1234', amount: 1, content: 'CC000001' },
    ]) {
      const code = vietQrPayload(input);
      const top = read(code);
      const account = read(top['38']);
      const receiver = read(account['01']);
      assert.equal(account['00'], 'A000000727');
      assert.equal(account['02'], 'QRIBFTTA'); // transfer to an account, not a card
      assert.equal(receiver['00'], input.bankBin);
      assert.equal(receiver['01'], input.accountNumber);
      assert.equal(top['53'], '704');
      assert.equal(top['54'], String(input.amount));
      assert.equal(top['58'], 'VN');
      assert.equal(read(top['62'])['08'], input.content);
      assert.equal(top['63'], crc16(code.slice(0, -4)));
      assert.ok(code.startsWith('000201'));
    }
  });
});
