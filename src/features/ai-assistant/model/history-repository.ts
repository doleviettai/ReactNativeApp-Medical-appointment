import type { SupabaseClient } from '@supabase/supabase-js';

import { isConversationId, isExchangeId, parseConversation, parseExchange, validateCursor } from './conversation-history';
import { parseReply } from './reply-parser';
import { AssistantError, type ConversationCursor, type ConversationPage, type MessagePage, type PendingExchange } from './types';

const PAGE = 30;
const SELECT = 'id,client_key,title,updated_at';
function checkError(error: { code?: string; message?: string } | null, status: number) {
  if (!error) return;
  if (error.code === '42501' && /permission denied/i.test(error.message ?? '')) throw new AssistantError('SERVER_PERMISSION_ERROR');
  if (status === 401 || status === 403 || error.code === '42501') throw new AssistantError('SIGN_IN_REQUIRED');
  if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(error.code ?? '')) throw new AssistantError('HISTORY_SETUP_REQUIRED');
  if (!status || /fetch|network|abort|timeout/i.test(error.message ?? '')) throw new AssistantError('NETWORK_ERROR');
  throw new AssistantError('UNAVAILABLE');
}

/** R5: pure TS. Caller's Supabase session and RLS isolate every list/read/delete/write. */
export function createHistoryRepository(client: SupabaseClient) {
  return {
    async list(userId: string, signal: AbortSignal, cursor?: ConversationCursor): Promise<ConversationPage> {
      if (cursor) validateCursor(cursor);
      let query = client.from('ai_conversations').select(SELECT).eq('user_id', userId)
        .order('updated_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE + 1);
      if (cursor) query = query.or('updated_at.lt.' + cursor.updatedAt + ',and(updated_at.eq.' + cursor.updatedAt + ',id.lt.' + cursor.id + ')');
      const { data, error, status } = await query.abortSignal(signal);
      checkError(error, status);
      if (!Array.isArray(data)) throw new AssistantError('INVALID_RESPONSE');
      const items = data.slice(0, PAGE).map(parseConversation);
      const last = items.at(-1);
      return { items, next: data.length > PAGE && last ? { updatedAt: last.updatedAt, id: last.id } : null };
    },
    async messages(conversationId: string, signal: AbortSignal, before?: string): Promise<MessagePage> {
      if (!isConversationId(conversationId) || (before !== undefined && !isExchangeId(before))) throw new AssistantError('INVALID_RESPONSE');
      let query = client.from('ai_conversation_exchanges').select('id,question,reply').eq('conversation_id', conversationId)
        .order('id', { ascending: false }).limit(PAGE + 1);
      if (before) query = query.lt('id', before);
      const { data, error, status } = await query.abortSignal(signal);
      checkError(error, status);
      if (!Array.isArray(data)) throw new AssistantError('INVALID_RESPONSE');
      const rows = data.slice(0, PAGE).reverse();
      return { messages: rows.flatMap(parseExchange), before: data.length > PAGE ? String(rows[0].id) : null };
    },
    async save(exchange: PendingExchange, signal: AbortSignal) {
      parseReply(exchange.reply);
      const { data, error, status } = await client.rpc('app_save_ai_exchange', {
        p_conversation_key: exchange.conversationKey, p_request_key: exchange.requestKey,
        p_question: exchange.question, p_reply: exchange.reply,
      }).abortSignal(signal);
      checkError(error, status);
      // PostgREST can encode a composite-returning RPC as a one-row array.
      return parseConversation(Array.isArray(data) && data.length === 1 ? data[0] : data);
    },
    async remove(conversationId: string, userId: string, signal: AbortSignal) {
      if (!isConversationId(conversationId)) throw new AssistantError('INVALID_RESPONSE');
      const { error, status } = await client.from('ai_conversations').delete().eq('id', conversationId).eq('user_id', userId).abortSignal(signal);
      checkError(error, status);
    },
  };
}
