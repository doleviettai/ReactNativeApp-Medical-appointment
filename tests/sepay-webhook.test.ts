import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { transferContent } from '../src/core/domain/payment-rules';
import { handle, type Env } from '../supabase/functions/sepay-webhook/index';

const LIVE = 'live-secret-for-tests';
const TEST = 'test-secret-for-tests';
const NOW = Date.parse('2026-12-26T03:00:00Z');

const envOf = (values: Record<string, string>): Env => ({ get: (name) => values[name] });
const ENV: Record<string, string> = {
  SEPAY_WEBHOOK_SECRET: LIVE,
  SEPAY_TEST_SECRET: TEST,
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_example' }),
};

/** Shape of SePay's call: https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook */
const PAYLOAD = {
  id: 92704,
  gateway: 'MBBank',
  transactionDate: '2026-12-26 09:59:58',
  accountNumber: '0123456789',
  subAccount: '',
  code: 'CC000125',
  content: 'MBVCB.7733.CC000125.CT tu 0123 Khám bệnh',
  transferType: 'in',
  description: '',
  transferAmount: 300000,
  accumulated: 19077000,
  referenceCode: 'FT26360123456',
};

function call(payload: unknown, options: { secret?: string; at?: number; sent?: string; signature?: string | null; method?: string } = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const timestamp = String(Math.floor((options.at ?? NOW) / 1000));
  const signature =
    options.signature === undefined ? `sha256=${createHmac('sha256', options.secret ?? LIVE).update(`${timestamp}.${body}`).digest('hex')}` : options.signature;
  const method = options.method ?? 'POST';
  return new Request('https://example.supabase.co/functions/v1/sepay-webhook', {
    method,
    headers: { 'content-type': 'application/json', 'x-sepay-timestamp': timestamp, ...(signature === null ? {} : { 'x-sepay-signature': signature }) },
    ...(method === 'GET' ? {} : { body: options.sent ?? body }),
  });
}

describe('SePay webhook', () => {
  const realFetch = globalThis.fetch;
  const realConsole = { log: console.log, warn: console.warn, error: console.error };
  let calls: { url: string; headers: Headers; body: { p_provider: string; p_tx: Record<string, string> } }[] = [];
  let logs: string[] = [];
  let answer: () => Response = () => new Response('"matched"');

  beforeEach(() => {
    calls = [];
    logs = [];
    answer = () => new Response('"matched"');
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
      return answer();
    }) as typeof fetch;
    for (const name of ['log', 'warn', 'error'] as const) console[name] = (...parts: unknown[]) => void logs.push(parts.join(' '));
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    Object.assign(console, realConsole);
  });

  const send = (request: Request, env = ENV, now = NOW) => handle(request, envOf(env), now);

  it('passes a signed transfer to the database and gives the answer SePay needs', async () => {
    const response = await send(call(PAYLOAD));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '{"success":true}');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://example.supabase.co/rest/v1/rpc/app_bank_transaction');
    assert.equal(calls[0].headers.get('apikey'), 'sb_secret_example');
    assert.equal(calls[0].headers.get('authorization'), null);
    assert.equal(calls[0].body.p_provider, 'sepay');
    assert.deepEqual(calls[0].body.p_tx, {
      id: '92704',
      amount: '300000',
      bank: 'MBBank',
      account: '0123456789',
      sub_account: '',
      code: 'CC000125',
      content: PAYLOAD.content,
      reference: 'FT26360123456',
      time: '2026-12-26 09:59:58',
    });
  });

  it('marks Test mode calls, and refuses them once the test secret is removed', async () => {
    assert.equal((await send(call(PAYLOAD, { secret: TEST }))).status, 200);
    assert.equal(calls[0].body.p_provider, 'sepay_test');
    const { SEPAY_TEST_SECRET: _removed, ...live } = ENV;
    assert.equal((await send(call(PAYLOAD, { secret: TEST }), live)).status, 401);
    assert.equal((await send(call(PAYLOAD), live)).status, 200);
    assert.equal(calls.length, 2);
  });

  it('refuses wrong, missing, altered and old signatures without touching the database', async () => {
    const altered = JSON.stringify({ ...PAYLOAD, transferAmount: 1 });
    const refused = [
      call(PAYLOAD, { secret: 'guess' }),
      call(PAYLOAD, { secret: '' }),
      call(PAYLOAD, { signature: null }),
      call(PAYLOAD, { signature: 'sha256=' }),
      call(PAYLOAD, { sent: altered }),
      call(PAYLOAD, { at: NOW - 25 * 3_600_000 }),
      call(PAYLOAD, { at: NOW + 25 * 3_600_000 }),
    ];
    for (const request of refused) assert.equal((await send(request)).status, 401);
    assert.equal((await send(call(PAYLOAD, { secret: '' }), { ...ENV, SEPAY_WEBHOOK_SECRET: '', SEPAY_TEST_SECRET: ' ' })).status, 401);
    assert.equal(calls.length, 0);
    // A call resent by hand some hours later is still accepted.
    assert.equal((await send(call(PAYLOAD, { at: NOW - 5 * 3_600_000 }))).status, 200);
  });

  it('answers success for money going out and never records it', async () => {
    const response = await send(call({ ...PAYLOAD, transferType: 'out' }));
    assert.equal(await response.text(), '{"success":true}');
    assert.equal(calls.length, 0);
  });

  it('refuses broken data', async () => {
    for (const payload of ['not json', 'null', { ...PAYLOAD, id: null }, { ...PAYLOAD, transferAmount: -5 }, { ...PAYLOAD, transferAmount: 1.5 }]) {
      assert.equal((await send(call(payload))).status, 400);
    }
    assert.equal((await send(call('x'.repeat(70_000)))).status, 413);
    assert.equal((await send(call(PAYLOAD, { method: 'GET' }))).status, 405);
    assert.equal(calls.length, 0);
  });

  it('answers 500 when the database fails, so SePay sends the transfer again', async () => {
    answer = () => new Response('{"code":"P0001","message":"boom"}', { status: 400 });
    assert.equal((await send(call(PAYLOAD))).status, 500);
    answer = () => {
      throw new TypeError('network');
    };
    assert.equal((await send(call(PAYLOAD))).status, 500);
    assert.equal((await send(call(PAYLOAD), { SEPAY_WEBHOOK_SECRET: LIVE })).status, 500);
  });

  it('uses the older service_role key when the project has no new keys', async () => {
    const { SUPABASE_SECRET_KEYS: _removed, ...rest } = ENV;
    await send(call(PAYLOAD), { ...rest, SUPABASE_SERVICE_ROLE_KEY: 'legacy.jwt.key' });
    assert.equal(calls[0].headers.get('apikey'), 'legacy.jwt.key');
    assert.equal(calls[0].headers.get('authorization'), 'Bearer legacy.jwt.key');
  });

  it('keeps secrets, names and the balance out of the log', async () => {
    await send(call(PAYLOAD));
    await send(call(PAYLOAD, { secret: 'guess' }));
    const written = logs.join('\n');
    assert.match(written, /92704/);
    for (const hidden of [LIVE, TEST, 'sb_secret_example', PAYLOAD.content, '19077000', '0123456789']) assert.ok(!written.includes(hidden));
  });
});

describe('Transfer content', () => {
  it('is CC and at least six digits, as configured in SePay', () => {
    assert.equal(transferContent('125'), 'CC000125');
    assert.equal(transferContent('pay-7'), 'CC000007');
    assert.equal(transferContent('1234567'), 'CC1234567');
  });
});
