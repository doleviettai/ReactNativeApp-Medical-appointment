import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClient } from '@supabase/supabase-js';

import { conversationContext, parseConversation, parseExchange } from '../src/features/ai-assistant/model/conversation-history';
import { createHistoryRepository } from '../src/features/ai-assistant/model/history-repository';
import { AssistantError, type AssistantReply, type ChatMessage } from '../src/features/ai-assistant/model/types';

const USER = '10000000-0000-4000-8000-000000000001';
const ID = '20000000-0000-4000-8000-000000000001';
const stored = { id: ID, client_key: 'conversation-key', title: 'Paracetamol là gì?', updated_at: '2026-12-28T03:00:00+00:00' };
const reply: AssistantReply = { text: 'Thông tin tham khảo', kind: 'answer', engine: 'gemini', actions: ['medications'],
  medicines: [{ id: 'demo-paracetamol', name: 'Paracetamol', ingredient: 'Paracetamol', strength: '500 mg', unit: 'vỉ 10 viên', priceVnd: 10000,
    summary: 'Thông tin thuốc', sourceLabel: 'NHS', sourceUrl: 'https://www.nhs.uk/medicines/paracetamol-for-adults/', demo: true }],
  specialties: [], doctors: [] };
const signal = () => new AbortController().signal;

function repository(body: unknown, status = 200) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const client = createClient('https://clinic.example', 'public-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (async (url, init = {}) => {
      calls.push({ url: new URL(String(url)), init });
      return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch },
  });
  return { api: createHistoryRepository(client), calls };
}

describe('saved AI conversation model', () => {
  it('restores question/reply cards while rejecting malformed stored data', () => {
    const parsed = parseExchange({ id: 12, question: 'Paracetamol là gì?', reply });
    assert.equal(parsed[0].role, 'user'); assert.equal(parsed[1].reply?.medicines[0].priceVnd, 10000);
    for (const bad of [{ id: 0, question: 'Hi', reply }, { id: 12, question: '', reply }, { id: 12, question: 'Hi', reply: {} }]) {
      assert.throws(() => parseExchange(bad), (e) => e instanceof AssistantError);
    }
    assert.deepEqual(parseConversation(stored), { id: ID, clientKey: 'conversation-key', title: stored.title, updatedAt: stored.updated_at });
    assert.equal(parseConversation({ ...stored, title: '💬'.repeat(80) }).title, '💬'.repeat(80));
    for (const bad of [{ ...stored, id: '../other-account' }, { ...stored, client_key: 'bad,key' }, { ...stored, updated_at: 'invalid' },
      { ...stored, title: '' }, { ...stored, title: 'x'.repeat(81) }]) assert.throws(() => parseConversation(bad), (e) => e instanceof AssistantError);
  });

  it('rebuilds bounded multi-turn context, includes medicine cards and excludes refusals/unanswered questions', () => {
    const messages: ChatMessage[] = [{ id: 'welcome', role: 'assistant', text: 'Welcome' }];
    for (let i = 0; i < 7; i++) messages.push(...parseExchange({ id: i + 1, question: 'Question ' + i, reply }));
    messages.push(...parseExchange({ id: 20, question: 'Write code', reply: { ...reply, kind: 'refusal' } }));
    messages.push(...parseExchange({ id: 21, question: 'Personal dose', reply: { ...reply, kind: 'medical_boundary' } }));
    messages.push({ id: 'pending', role: 'user', text: 'Still unanswered' });
    const context = conversationContext(messages);
    assert.equal(context.length, 8); assert.equal(context[0].text, 'Question 3');
    assert.ok(context[1].text.includes('Paracetamol 500 mg')); assert.ok(context[1].text.includes('10000'));
    assert.ok(!context.some((t) => /Write code|Personal dose|Still unanswered/.test(t.text)));
    assert.ok(context.every((t) => t.text.length <= 2000));
  });

  it('does not forward the original symptom phrase from a rules-based directory lookup to Gemini', () => {
    const messages = parseExchange({ id: 1, question: 'Tôi bị ngứa da thì đến khoa nào?', reply: { ...reply, engine: 'rules', text: 'Xem chuyên khoa Da liễu',
      specialties: [{ id: '7', name: 'Da liễu' }], medicines: [] } });
    const context = conversationContext(messages);
    assert.equal(context.length, 2); assert.ok(context[0].text.includes('Da liễu'));
    assert.ok(!context.some((turn) => turn.text.includes('Tôi bị ngứa')));
  });
});

describe('AI history Supabase repository', () => {
  it('filters lists by account and uses a stable timestamp/ID cursor', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({ ...stored, id: '20000000-0000-4000-8000-' + String(i + 1).padStart(12, '0') }));
    const { api, calls } = repository(rows);
    const page = await api.list(USER, signal());
    assert.equal(page.items.length, 30); assert.ok(page.next);
    assert.equal(calls[0].url.searchParams.get('user_id'), 'eq.' + USER);
    assert.equal(calls[0].url.searchParams.get('order'), 'updated_at.desc,id.desc');
    await api.list(USER, signal(), page.next!);
    assert.ok(calls[1].url.searchParams.get('or')?.includes('id.lt.'));
  });

  it('paginates exchanges oldest-to-newest without dropping the boundary pair', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({ id: 100 - i, question: 'Q' + (100 - i), reply }));
    const { api, calls } = repository(rows);
    const page = await api.messages(ID, signal());
    assert.equal(page.messages.length, 60); assert.equal(page.messages[0].text, 'Q71');
    assert.equal(page.messages.at(-1)?.reply?.text, reply.text); assert.equal(page.before, '71');
    await api.messages(ID, signal(), page.before!);
    assert.equal(calls[1].url.searchParams.get('id'), 'lt.71');
    assert.equal(calls[0].url.searchParams.get('conversation_id'), 'eq.' + ID);
  });

  it('uses the same idempotency keys when retrying a save and persists the entire reply', async () => {
    const { api, calls } = repository(stored);
    const exchange = { conversationKey: 'conversation-key', requestKey: 'request-key', question: 'Paracetamol là gì?', reply };
    await api.save(exchange, signal()); await api.save(exchange, signal());
    assert.equal(calls[0].url.pathname, '/rest/v1/rpc/app_save_ai_exchange');
    assert.equal(calls[0].init.body, calls[1].init.body);
    const payload = JSON.parse(String(calls[0].init.body));
    assert.equal(payload.p_request_key, 'request-key'); assert.deepEqual(payload.p_reply, reply);
    assert.ok(!('user_id' in payload));
  });

  it('deletes only the selected conversation with an explicit account filter', async () => {
    const { api, calls } = repository(null, 204);
    await api.remove(ID, USER, signal());
    assert.equal(calls[0].init.method, 'DELETE');
    assert.equal(calls[0].url.searchParams.get('id'), 'eq.' + ID);
    assert.equal(calls[0].url.searchParams.get('user_id'), 'eq.' + USER);
  });

  it('accepts a composite RPC row as either an object or a one-row array, never an empty result', async () => {
    const exchange = { conversationKey: 'conversation-key', requestKey: 'request-key', question: 'Hi', reply };
    const { api } = repository([stored]);
    assert.equal((await api.save(exchange, signal())).id, ID);
    const empty = repository([]);
    await assert.rejects(() => empty.api.save(exchange, signal()), (e) => e instanceof AssistantError && e.code === 'INVALID_RESPONSE');
  });

  it('reports a missing migration distinctly from auth/network failures', async () => {
    for (const [code, status, expected] of [['PGRST205', 404, 'HISTORY_SETUP_REQUIRED'], ['PGRST202', 404, 'HISTORY_SETUP_REQUIRED'],
      ['42501', 403, 'SIGN_IN_REQUIRED'], ['unknown', 500, 'UNAVAILABLE']] as const) {
      const { api } = repository({ code, message: 'Test error' }, status);
      await assert.rejects(() => api.list(USER, signal()), (error) => error instanceof AssistantError && error.code === expected);
    }
  });

  it('reports missing function execute grants as a server permission error rather than session expiry', async () => {
    const { api } = repository({ code: '42501', message: 'permission denied for function app_save_ai_exchange' }, 403);
    await assert.rejects(() => api.save({ conversationKey: 'conversation-key', requestKey: 'request-key', question: 'Hi', reply }, signal()),
      (e) => e instanceof AssistantError && e.code === 'SERVER_PERMISSION_ERROR');
  });

  it('rejects unsafe IDs/cursors without making a request and respects cancellation', async () => {
    const { api, calls } = repository([]);
    await assert.rejects(() => api.messages('../other', signal()), (e) => e instanceof AssistantError);
    await assert.rejects(() => api.messages(ID, signal(), '1,other.eq.1'), (e) => e instanceof AssistantError);
    await assert.rejects(() => api.list(USER, signal(), { id: ID, updatedAt: '2026-01-01,other.eq.1' }), (e) => e instanceof AssistantError);
    assert.equal(calls.length, 0);
    const controller = new AbortController(); controller.abort();
    const abortClient = createClient('https://clinic.example', 'public-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (async (_url, init) => {
        assert.ok(init?.signal?.aborted); throw new DOMException('aborted', 'AbortError');
      }) as typeof fetch },
    });
    await assert.rejects(() => createHistoryRepository(abortClient).list(USER, controller.signal),
      (e) => e instanceof AssistantError && e.code === 'NETWORK_ERROR');
  });
});
