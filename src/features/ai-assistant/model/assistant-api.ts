import { parseReply } from './reply-parser';
import { AssistantError, MAX_MESSAGE_LENGTH, type AssistantReply, type ConversationTurn } from './types';

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
interface FunctionResponse { status: number; json(): Promise<unknown> }
function functionResponse(value: unknown): value is FunctionResponse {
  // Native/expo fetch and SDK responses need not share the same Response constructor.
  return record(value) && typeof value.status === 'number' && typeof value.json === 'function';
}
interface InvocationResult { data: unknown; error: unknown; response?: unknown }
interface InvocationOptions { body: { message: string; history: ConversationTurn[] }; signal: AbortSignal; timeout: number }
type Invoke = (options: InvocationOptions) => Promise<InvocationResult>;

/** Covers session refresh, network and response parsing with one bounded, cancellable deadline. */
export async function requestAssistant(invoke: Invoke, message: string, history: ConversationTurn[], signal: AbortSignal, timeoutMs = 35000): Promise<AssistantReply> {
  const text = message.trim();
  if (!text || text.length > MAX_MESSAGE_LENGTH) throw new AssistantError('INVALID_RESPONSE');
  const controller = new AbortController();
  let rejectCancelled: (reason: unknown) => void = () => {};
  const cancelled = new Promise<never>((_, reject) => { rejectCancelled = reject; });
  const abort = () => {
    controller.abort();
    const error = new Error('Cancelled'); error.name = 'AbortError'; rejectCancelled(error);
  };
  const timer = setTimeout(() => {
    controller.abort(); rejectCancelled(new AssistantError('TIMEOUT'));
  }, timeoutMs);
  signal.addEventListener('abort', abort, { once: true });
  try {
    if (signal.aborted) abort();
    const invokeResult = Promise.resolve().then(() => {
      if (controller.signal.aborted) return cancelled;
      return invoke({ body: { message: text, history }, signal: controller.signal, timeout: timeoutMs });
    });
    return await Promise.race([invokeResult.then(parseInvocation), cancelled]);
  } catch (error) {
    if (error instanceof AssistantError || signal.aborted) throw error;
    if (record(error) && ['AbortError', 'TimeoutError'].includes(String(error.name))) throw new AssistantError('TIMEOUT');
    throw new AssistantError('NETWORK_ERROR');
  } finally {
    clearTimeout(timer); signal.removeEventListener('abort', abort);
  }
}

async function parseInvocation({ data, error, response }: InvocationResult): Promise<AssistantReply> {
  if (!error) return parseReply(data);
  const context = record(error) ? error.context : undefined;
  const http = functionResponse(response) ? response : functionResponse(context) ? context : null;
  let code = '';
  try { const body = await http?.json(); if (record(body)) code = String(body.error ?? ''); } catch { /* A gateway may return plain text. */ }
  if (code === 'database_permission') throw new AssistantError('SERVER_PERMISSION_ERROR');
  if (code === 'patient_required') throw new AssistantError('PATIENT_REQUIRED');
  if (http?.status === 401 || http?.status === 403) throw new AssistantError('SIGN_IN_REQUIRED');
  if (code === 'provider_quota') throw new AssistantError('PROVIDER_QUOTA');
  if (http?.status === 429) throw new AssistantError('RATE_LIMITED');
  if (code === 'timeout' || http?.status === 408 || http?.status === 504) throw new AssistantError('TIMEOUT');
  if (code === 'setup_required' || http?.status === 404) throw new AssistantError('SETUP_REQUIRED');
  if (code === 'invalid_response' || code === 'invalid_input') throw new AssistantError('INVALID_RESPONSE');
  if (!http) {
    if (record(context) && ['AbortError', 'TimeoutError'].includes(String(context.name))) throw new AssistantError('TIMEOUT');
    if (record(error) && error.name === 'FunctionsRelayError') throw new AssistantError('UNAVAILABLE');
    throw new AssistantError('NETWORK_ERROR');
  }
  throw new AssistantError('UNAVAILABLE');
}
