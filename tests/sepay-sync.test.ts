import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { handle, type Env } from '../supabase/functions/sepay-sync/index';

const ENV: Record<string, string> = {
  SEPAY_API_TOKEN: 'live-token-for-tests',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_example' }),
};
const envOf = (values: Record<string, string>): Env => ({ get: (name) => values[name] });

/** Shape of SePay's answer: https://developer.sepay.vn/vi/sepay-api/v2/giao-dich/danh-sach */
const row = (extra: Record<string, unknown> = {}) => ({
  id: '0b6f3a54-1c1e-4b0e-9a7f-0d8f3f7f6a11',
  transaction_date: '2026-12-26 09:59:58',
  account_number: '0123456789',
  va: null,
  transfer_type: 'in',
  amount_in: 300000,
  amount_out: 0,
  accumulated: 19077000,
  transaction_content: 'MBVCB.7733.CC000125.CT tu 0123',
  reference_number: 'FT26360123456',
  code: 'CC000125',
  bank_brand_name: 'MBBank',
  ...extra,
});
const page = (rows: unknown[], has_more = false) => Response.json({ status: 'success', data: rows, meta: { pagination: { has_more } } });

interface Call {
  url: URL;
  headers: Headers;
  body: Record<string, unknown> | null;
}

describe('SePay: transfers that were never reported', () => {
  const realFetch = globalThis.fetch;
  const realConsole = { log: console.log, warn: console.warn, error: console.error };
  let calls: Call[] = [];
  let logs: string[] = [];
  let waits: number[] = [];
  let start: () => Response = () => Response.json({ from: '2026-12-20 10:00:00' });
  let sepay: (call: Call) => Response = () => page([row()]);
  let record: (call: Call) => Response = () => Response.json({ added: 1, matched: 1, failed: 0 });

  beforeEach(() => {
    calls = [];
    logs = [];
    waits = [];
    start = () => Response.json({ from: '2026-12-20 10:00:00' });
    sepay = () => page([row()]);
    record = () => Response.json({ added: 1, matched: 1, failed: 0 });
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      const call: Call = { url: new URL(String(url)), headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : null };
      calls.push(call);
      if (call.url.pathname.endsWith('/app_admin_bank_sync_start')) return start();
      return call.url.pathname.endsWith('/app_bank_sync') ? record(call) : sepay(call);
    }) as typeof fetch;
    for (const name of ['log', 'warn', 'error'] as const) console[name] = (...parts: unknown[]) => void logs.push(parts.join(' '));
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    Object.assign(console, realConsole);
  });

  const press = async (env = ENV, headers: Record<string, string> = { authorization: 'Bearer admin-session', apikey: 'sb_publishable_example' }) => {
    const request = new Request('https://example.supabase.co/functions/v1/sepay-sync', { method: 'POST', headers });
    const response = await handle(request, envOf(env), async (ms) => void waits.push(ms));
    return { status: response.status, body: (await response.json()) as Record<string, unknown>, headers: response.headers };
  };
  const toSepay = () => calls.filter((c) => c.url.hostname.endsWith('sepay.vn'));
  const toRecord = () => calls.filter((c) => c.url.pathname.endsWith('/app_bank_sync'));

  it('asks as the administrator, reads SePay and records with the server key', async () => {
    const { status, body, headers } = await press();
    assert.equal(status, 200);
    assert.deepEqual(body, { checked: 1, added: 1, matched: 1, failed: 0, more: false });
    assert.equal(headers.get('access-control-allow-origin'), '*');

    assert.equal(calls[0].url.pathname, '/rest/v1/rpc/app_admin_bank_sync_start');
    assert.equal(calls[0].headers.get('authorization'), 'Bearer admin-session');
    assert.equal(calls[0].headers.get('apikey'), 'sb_publishable_example');

    const [asked] = toSepay();
    assert.equal(asked.url.origin + asked.url.pathname, 'https://userapi.sepay.vn/v2/transactions');
    assert.equal(asked.headers.get('authorization'), 'Bearer live-token-for-tests');
    assert.equal(asked.url.searchParams.get('transaction_date_from'), '2026-12-20 10:00:00');
    assert.equal(asked.url.searchParams.get('transfer_type'), 'in');

    const [recorded] = toRecord();
    assert.equal(recorded.headers.get('apikey'), 'sb_secret_example');
    assert.equal(recorded.headers.get('authorization'), null);
    assert.deepEqual(recorded.body, {
      p_provider: 'sepay',
      p_list: [
        {
          id: '0b6f3a54-1c1e-4b0e-9a7f-0d8f3f7f6a11',
          amount: '300000',
          bank: 'MBBank',
          account: '0123456789',
          sub_account: '',
          code: 'CC000125',
          content: 'MBVCB.7733.CC000125.CT tu 0123',
          reference: 'FT26360123456',
          time: '2026-12-26 09:59:58',
        },
      ],
    });
  });

  it('stops before SePay for anyone who is not an administrator, and when pressed too often', async () => {
    assert.deepEqual((await press(ENV, { apikey: 'sb_publishable_example' })).body, { error: 'FORBIDDEN' });
    assert.equal(calls.length, 0);
    for (const [answer, code] of [
      [() => Response.json({ code: 'P0001', message: 'FORBIDDEN' }, { status: 400 }), 'FORBIDDEN'],
      [() => Response.json({ code: 'PGRST301', message: 'JWT expired' }, { status: 401 }), 'FORBIDDEN'],
      [() => Response.json({ code: 'P0001', message: 'TOO_MANY_REQUESTS' }, { status: 400 }), 'TOO_MANY_REQUESTS'],
      [() => Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }), 'BANK_SYNC_OFF'],
      [() => new Response('upstream error', { status: 503 }), 'BANK_SYNC_FAILED'],
    ] as [() => Response, string][]) {
      start = answer;
      const { status, body } = await press();
      assert.ok(status >= 400);
      assert.deepEqual(body, { error: code });
    }
    assert.equal(toSepay().length + toRecord().length, 0);
  });

  it('reads every page, slowly enough for SePay, and stops at the limit', async () => {
    sepay = ({ url }) => page([row()], Number(url.searchParams.get('page')) < 3);
    assert.deepEqual((await press()).body, { checked: 3, added: 3, matched: 3, failed: 0, more: false });
    assert.equal(waits.length, 2);
    assert.ok(waits.every((ms) => ms >= 334));

    sepay = () => page([row()], true);
    calls = [];
    const { body } = await press();
    assert.equal(body.more, true);
    assert.equal(toSepay().length, 10);
  });

  it('keeps test money apart and uses the sandbox for it', async () => {
    const { SEPAY_API_TOKEN: _live, ...rest } = ENV;
    await press({ ...rest, SEPAY_TEST_API_TOKEN: 'test-token-for-tests' });
    assert.equal(toSepay()[0].url.hostname, 'userapi-sandbox.sepay.vn');
    assert.equal(toRecord()[0].body?.p_provider, 'sepay_test');
    calls = [];
    assert.deepEqual((await press(rest)).body, { error: 'BANK_SYNC_OFF' });
    assert.equal(toSepay().length, 0);
  });

  it('leaves out money going out, and lets the database refuse values it cannot read', async () => {
    sepay = () => page([row({ transfer_type: 'out', amount_in: 0, amount_out: 5000 }), row({ amount_in: '300000.00' }), row({ amount_in: 'nhiều' })]);
    record = () => Response.json({ added: 1, matched: 0, failed: 1 });
    assert.deepEqual((await press()).body, { checked: 2, added: 1, matched: 0, failed: 1, more: false });
    assert.deepEqual((toRecord()[0].body?.p_list as { amount: string }[]).map((t) => t.amount), ['300000', '']);
    // Nothing arrived: the database is not asked at all.
    calls = [];
    sepay = () => page([]);
    assert.deepEqual((await press()).body, { checked: 0, added: 0, matched: 0, failed: 0, more: false });
    assert.equal(toRecord().length, 0);
  });

  it('waits when SePay is busy, and reports when it does not answer', async () => {
    let busy = 2;
    sepay = () => (busy-- > 0 ? new Response('', { status: 429 }) : page([row()]));
    assert.equal((await press()).status, 200);
    for (const [answer, code] of [
      [() => new Response('', { status: 429 }), 'BANK_SYNC_FAILED'],
      [() => new Response('oops', { status: 500 }), 'BANK_SYNC_FAILED'],
      [() => new Response('<html>'), 'BANK_SYNC_FAILED'],
      [() => Response.json({ message: 'Unauthorized' }, { status: 401 }), 'BANK_SYNC_OFF'],
    ] as [() => Response, string][]) {
      sepay = answer;
      assert.deepEqual((await press()).body, { error: code });
    }
    sepay = () => {
      throw new TypeError('network');
    };
    assert.deepEqual((await press()).body, { error: 'BANK_SYNC_FAILED' });
    sepay = () => page([row()]);
    record = () => Response.json({ message: 'boom' }, { status: 500 });
    assert.deepEqual((await press()).body, { error: 'BANK_SYNC_FAILED' });
  });

  it('answers the browser check of the web version', async () => {
    const request = new Request('https://example.supabase.co/functions/v1/sepay-sync', {
      method: 'OPTIONS',
      headers: { 'access-control-request-headers': 'authorization,apikey,x-client-info' },
    });
    const response = await handle(request, envOf(ENV));
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-headers'), 'authorization,apikey,x-client-info');
    assert.equal(calls.length, 0);
  });

  it('keeps keys, names and the balance out of the log', async () => {
    await press();
    sepay = () => Response.json({ message: 'Unauthorized' }, { status: 401 });
    await press();
    const written = logs.join('\n');
    assert.match(written, /"checked":1/);
    for (const hidden of ['live-token-for-tests', 'sb_secret_example', 'admin-session', 'CC000125', '0123456789', '19077000']) assert.ok(!written.includes(hidden));
  });
});
