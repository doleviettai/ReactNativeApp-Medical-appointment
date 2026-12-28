/**
 * Supabase Edge Function: finds transfers that SePay could not deliver to `sepay-webhook`. SePay gives up
 * after about 33 minutes, so a longer outage would leave money in the bank that the app never hears of.
 *
 *   administrator → permission check in SQL (`app_admin_bank_sync_start`) → SePay's API → SQL `app_bank_sync`
 *
 * `app_bank_sync` records each transfer the way the webhook does and skips the ones already there.
 * Runs on Supabase (Deno), not in the app. One file without imports, like `sepay-webhook`. `handle` is
 * exported for the tests in `tests/sepay-sync.test.ts`.
 *
 * Secrets (Edge Function Secrets, never in the app or in git):
 *   SEPAY_API_TOKEN       API token of the live SePay account
 *   SEPAY_TEST_API_TOKEN  API token made in SePay's Test mode. Delete it before taking real payments.
 * Setup: supabase/setup/SEPAY.md
 */

export interface Env {
  get(name: string): string | undefined;
}

/** Error answers carry a code of `src/core/errors.ts`, which the app turns into Vietnamese text. */
type ErrorCode = 'FORBIDDEN' | 'BANK_SYNC_OFF' | 'BANK_SYNC_FAILED';

const SOURCES = [
  { provider: 'sepay', secret: 'SEPAY_API_TOKEN', base: 'https://userapi.sepay.vn/v2' },
  { provider: 'sepay_test', secret: 'SEPAY_TEST_API_TOKEN', base: 'https://userapi-sandbox.sepay.vn/v2' },
] as const;

/** Most rows SePay gives per page, and most rows `app_bank_sync` takes. */
const PAGE = 100;
const MAX_PAGES = 10;
/** SePay allows 3 requests per second. */
const PAUSE_MS = 400;
const BUSY_PAUSE_MS = 1500;
const BUSY_TRIES = 3;
const TIMEOUT_MS = 15_000;

class SyncError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}
const fail = (code: ErrorCode, status: number) => new SyncError(code, status);

type Row = Record<string, unknown>;
type Wait = (ms: number) => Promise<unknown>;

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** Server key that Supabase puts in the function's environment (same as in `sepay-webhook`). */
function serverHeaders(env: Env): Record<string, string> | null {
  try {
    const keys = JSON.parse(env.get('SUPABASE_SECRET_KEYS') ?? '') as Record<string, unknown>;
    const key = keys.default ?? Object.values(keys)[0];
    // New secret keys are not tokens and go in `apikey` only.
    if (typeof key === 'string' && key) return { apikey: key };
  } catch {
    // Older projects only have the service_role key below.
  }
  const legacy = env.get('SUPABASE_SERVICE_ROLE_KEY');
  return legacy ? { apikey: legacy, authorization: `Bearer ${legacy}` } : null;
}

const callSql = (url: string, name: string, headers: Record<string, string>, args: unknown) =>
  fetch(`${url}/rest/v1/rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(args) });

/** Runs as the signed-in user, so the database decides who may do this and how often. Returns where to start. */
async function startOf(request: Request, url: string): Promise<string> {
  const authorization = request.headers.get('authorization');
  const apikey = request.headers.get('apikey');
  if (!authorization || !apikey) throw fail('FORBIDDEN', 401);
  const response = await callSql(url, 'app_admin_bank_sync_start', { apikey, authorization }, {});
  const answer = (await response.json().catch(() => null)) as { from?: unknown; code?: unknown; message?: unknown } | null;
  if (response.ok) {
    if (typeof answer?.from === 'string') return answer.from;
    throw fail('BANK_SYNC_FAILED', 500);
  }
  // The SQL functions raise the app's own error codes, e.g. FORBIDDEN or TOO_MANY_REQUESTS.
  if (typeof answer?.message === 'string' && /^[A-Z][A-Z_]+$/.test(answer.message)) {
    throw new SyncError(answer.message, answer.message === 'FORBIDDEN' ? 403 : 409);
  }
  if (response.status === 401 || response.status === 403) throw fail('FORBIDDEN', 403);
  // The function is missing: 02_app_features.sql was not run again.
  if (answer?.code === 'PGRST202') throw fail('BANK_SYNC_OFF', 409);
  throw fail('BANK_SYNC_FAILED', 500);
}

async function readPage(base: string, token: string, from: string, page: number, wait: Wait): Promise<{ rows: Row[]; more: boolean }> {
  const query = new URLSearchParams({
    transfer_type: 'in',
    transaction_date_from: from,
    transaction_date_sort: 'asc',
    per_page: String(PAGE),
    page: String(page),
  });
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${base}/transactions?${query}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 429 && attempt < BUSY_TRIES) {
      await wait(BUSY_PAUSE_MS);
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      console.error('sepay-sync: SePay refused the API token');
      throw fail('BANK_SYNC_OFF', 409);
    }
    const answer = (response.ok ? await response.json().catch(() => null) : null) as { data?: unknown; meta?: { pagination?: { has_more?: unknown } } } | null;
    if (!Array.isArray(answer?.data)) {
      console.error(`sepay-sync: SePay answered ${response.status}`);
      throw fail('BANK_SYNC_FAILED', 502);
    }
    return { rows: answer.data as Row[], more: answer.meta?.pagination?.has_more === true };
  }
}

/** SePay's API names the fields differently from its webhook. Bad values are left for the database to refuse. */
function toTransaction(row: Row) {
  const amount = Number(row.amount_in);
  return {
    id: text(row.id),
    amount: Number.isSafeInteger(amount) ? String(amount) : '',
    bank: text(row.bank_brand_name),
    account: text(row.account_number),
    sub_account: text(row.va),
    code: text(row.code),
    content: text(row.transaction_content),
    reference: text(row.reference_number),
    time: text(row.transaction_date),
  };
}

async function syncAll(request: Request, env: Env, wait: Wait) {
  const url = env.get('SUPABASE_URL');
  const server = serverHeaders(env);
  if (!url || !server) {
    console.error('sepay-sync: SUPABASE_URL or the server key is missing');
    throw fail('BANK_SYNC_FAILED', 500);
  }
  const from = await startOf(request, url);
  const sources = SOURCES.map((s) => ({ ...s, token: env.get(s.secret)?.trim() ?? '' })).filter((s) => s.token);
  if (!sources.length) throw fail('BANK_SYNC_OFF', 409);

  const total = { checked: 0, added: 0, matched: 0, failed: 0, more: false };
  for (const { provider, base, token } of sources) {
    for (let page = 1; ; page++) {
      const { rows, more } = await readPage(base, token, from, page, wait);
      const list = rows.filter((row) => row.transfer_type !== 'out').map(toTransaction);
      if (list.length) {
        const response = await callSql(url, 'app_bank_sync', server, { p_provider: provider, p_list: list });
        const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        if (!response.ok || !answer) {
          console.error(`sepay-sync: database answered ${response.status} ${text(answer?.message).slice(0, 200)}`);
          throw fail('BANK_SYNC_FAILED', 500);
        }
        total.checked += list.length;
        for (const key of ['added', 'matched', 'failed'] as const) total[key] += Number(answer[key]) || 0;
      }
      if (!more) break;
      if (page === MAX_PAGES) {
        total.more = true;
        break;
      }
      await wait(PAUSE_MS);
    }
  }
  console.log(`sepay-sync: ${JSON.stringify(total)}`);
  return total;
}

export async function handle(request: Request, env: Env, wait: Wait = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<Response> {
  // The web version of the app calls from another address. No cookies are involved, so any origin may ask.
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': request.headers.get('access-control-request-headers') ?? 'authorization, apikey, content-type, x-client-info',
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } });

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  try {
    return json(200, await syncAll(request, env, wait));
  } catch (error) {
    if (error instanceof SyncError) return json(error.status, { error: error.code });
    // Network failure or timeout. The text could hold an address, never a key.
    console.error(`sepay-sync: ${error instanceof Error ? error.name : 'unknown error'}`);
    return json(502, { error: 'BANK_SYNC_FAILED' });
  }
}

declare const Deno: { env: Env; serve(handler: (request: Request) => Promise<Response>): void } | undefined;
if (typeof Deno !== 'undefined') {
  const { env } = Deno;
  Deno.serve((request) => handle(request, env));
}
