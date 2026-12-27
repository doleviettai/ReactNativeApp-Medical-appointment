/**
 * Supabase Edge Function: SePay calls it when money reaches the clinic's bank account.
 *
 *   SePay → signature check here → SQL `app_bank_transaction` → the charge is paid, the booking confirmed.
 *
 * Runs on Supabase (Deno), not in the app. One file without imports, so it can also be pasted into the
 * dashboard editor. `handle` is exported for the tests in `tests/sepay-webhook.test.ts`.
 *
 * Secrets (Edge Function Secrets, never in the app or in git):
 *   SEPAY_WEBHOOK_SECRET  secret of the live webhook
 *   SEPAY_TEST_SECRET     secret of the webhook made in SePay's Test mode. Simulated money confirms real
 *                         bookings while it is set, so delete it before taking real payments.
 * Setup: supabase/setup/SEPAY.md
 */

export interface Env {
  get(name: string): string | undefined;
}

type Provider = 'sepay' | 'sepay_test';

const MAX_BODY = 64 * 1024;
/**
 * SePay does not say whether a resent call is signed again, and it may be resent by hand hours later.
 * Replaying an old call is harmless: a transaction id is recorded only once.
 */
const MAX_AGE_SECONDS = 24 * 3600;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const refuse = (status: number, error: string) => json(status, { success: false, error });

/** SePay counts a call as delivered only with exactly this answer. */
const received = () => json(200, { success: true });

async function hmacHex(secret: string, text: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares without stopping at the first difference, so the time taken reveals nothing. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Which webhook signed this body, or null when the signature is wrong or too old. */
async function signedBy(request: Request, body: string, env: Env, nowMs: number): Promise<Provider | null> {
  const timestamp = request.headers.get('x-sepay-timestamp')?.trim() ?? '';
  const signature = (request.headers.get('x-sepay-signature')?.trim() ?? '').toLowerCase();
  if (!/^\d{1,12}$/.test(timestamp) || !signature.startsWith('sha256=')) return null;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return null;
  const secrets: [Provider, string | undefined][] = [
    ['sepay', env.get('SEPAY_WEBHOOK_SECRET')],
    ['sepay_test', env.get('SEPAY_TEST_SECRET')],
  ];
  for (const [provider, secret] of secrets) {
    if (secret?.trim() && sameText(signature, `sha256=${await hmacHex(secret.trim(), `${timestamp}.${body}`)}`)) return provider;
  }
  return null;
}

/** Server key that Supabase puts in the function's environment. */
function serverKey(env: Env): { key: string; legacy: boolean } | null {
  try {
    const keys = JSON.parse(env.get('SUPABASE_SECRET_KEYS') ?? '') as Record<string, unknown>;
    const key = keys.default ?? Object.values(keys)[0];
    if (typeof key === 'string' && key) return { key, legacy: false };
  } catch {
    // Older projects only have the service_role key below.
  }
  const legacy = env.get('SUPABASE_SERVICE_ROLE_KEY');
  return legacy ? { key: legacy, legacy: true } : null;
}

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

export async function handle(request: Request, env: Env, nowMs: number = Date.now()): Promise<Response> {
  if (request.method !== 'POST') return refuse(405, 'method_not_allowed');
  const body = await request.text();
  if (body.length > MAX_BODY) return refuse(413, 'too_large');

  const provider = await signedBy(request, body, env, nowMs);
  if (!provider) {
    console.warn('sepay-webhook: wrong or missing signature');
    return refuse(401, 'invalid_signature');
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return refuse(400, 'invalid_json');
  }
  const id = text(data?.id);
  const amount = text(data?.transferAmount);
  if (!id || !/^\d{1,12}$/.test(amount)) return refuse(400, 'invalid_payload');
  // Money going out (refunds, the clinic's own spending) is none of the app's business.
  if (data.transferType !== 'in' || Number(amount) === 0) return received();

  const url = env.get('SUPABASE_URL');
  const server = serverKey(env);
  if (!url || !server) {
    console.error('sepay-webhook: SUPABASE_URL or the server key is missing');
    return refuse(500, 'not_configured');
  }

  // The running balance (`accumulated`) is left out on purpose: the app has no use for it.
  const transaction = {
    id,
    amount,
    bank: text(data.gateway),
    account: text(data.accountNumber),
    sub_account: text(data.subAccount),
    code: text(data.code),
    content: text(data.content),
    reference: text(data.referenceCode),
    time: text(data.transactionDate),
  };
  let response: Response;
  try {
    response = await fetch(`${url}/rest/v1/rpc/app_bank_transaction`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: server.key,
        // New secret keys are not tokens and go in `apikey` only.
        ...(server.legacy ? { authorization: `Bearer ${server.key}` } : {}),
      },
      body: JSON.stringify({ p_provider: provider, p_tx: transaction }),
    });
  } catch {
    console.error(`sepay-webhook: transaction ${id}: database unreachable`);
    return refuse(500, 'database_unreachable');
  }
  const answer = await response.text();
  if (!response.ok) {
    // Not recorded: the error answer makes SePay send it again.
    console.error(`sepay-webhook: transaction ${id}: database answered ${response.status} ${answer.slice(0, 200)}`);
    return refuse(500, 'database_error');
  }
  console.log(`sepay-webhook: ${provider} transaction ${id}: ${answer.slice(0, 40)}`);
  return received();
}

declare const Deno: { env: Env; serve(handler: (request: Request) => Promise<Response>): void } | undefined;
if (typeof Deno !== 'undefined') {
  const { env } = Deno;
  Deno.serve((request) => handle(request, env));
}
