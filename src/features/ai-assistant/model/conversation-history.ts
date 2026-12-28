import { parseReply } from './reply-parser';
import {
  AssistantError, MAX_HISTORY_TEXT_LENGTH, MAX_HISTORY_TURNS,
  type ChatMessage, type ConversationCursor, type ConversationTurn, type SavedConversation,
} from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isConversationId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
export const isExchangeId = (value: unknown): value is string => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function parseConversation(value: unknown): SavedConversation {
  if (!record(value) || !isConversationId(value.id) || typeof value.client_key !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(value.client_key) || typeof value.title !== 'string' || !value.title.trim() || Array.from(value.title).length > 80 ||
      typeof value.updated_at !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(value.updated_at) || !Number.isFinite(Date.parse(value.updated_at))) {
    throw new AssistantError('INVALID_RESPONSE');
  }
  return { id: value.id, clientKey: value.client_key, title: value.title, updatedAt: value.updated_at };
}

export function parseExchange(value: unknown): ChatMessage[] {
  if (!record(value) || !isExchangeId(String(value.id)) || typeof value.question !== 'string' || !value.question.trim() || value.question.length > 1200) {
    throw new AssistantError('INVALID_RESPONSE');
  }
  const reply = parseReply(value.reply);
  return [{ id: String(value.id) + '-u', role: 'user', text: value.question },
    { id: String(value.id) + '-a', role: 'assistant', text: reply.text, reply }];
}

/** Restore only complete, in-scope pairs. Stored refusals/clinical questions are not forwarded later. */
export function conversationContext(messages: readonly ChatMessage[]): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  for (let i = 0; i + 1 < messages.length; i++) {
    const question = messages[i], answer = messages[i + 1];
    if (question.role !== 'user' || answer.role !== 'assistant' || answer.reply?.kind !== 'answer') continue;
    const reply = answer.reply;
    const text = [reply.text, ...reply.specialties.map((s) => s.name), ...reply.doctors.map((d) => d.name + ' — ' + d.specialtyName),
      ...reply.medicines.map((m) => m.name + ' ' + m.strength + ' — demo ' + m.priceVnd + ' VND/' + m.unit)].join('\n');
    // Directory rules can receive a symptom phrase. Only the catalog topic goes to Gemini later.
    const questionText = reply.engine === 'rules' ? 'Tra cứu danh mục chuyên khoa: ' + reply.specialties.map((s) => s.name).join(', ') : question.text;
    turns.push({ role: 'user', text: questionText.slice(0, MAX_HISTORY_TEXT_LENGTH) },
      { role: 'assistant', text: text.slice(0, MAX_HISTORY_TEXT_LENGTH) });
    i++;
  }
  return turns.slice(-MAX_HISTORY_TURNS);
}

export function validateCursor(cursor: ConversationCursor) {
  parseConversation({ id: cursor.id, client_key: 'cursor', title: 'cursor', updated_at: cursor.updatedAt });
}

/** Deduplication key, not a credential. The database scopes it to the authenticated account. */
export function conversationKey(): string {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
}
