import { isRemote, remoteClient } from '@/core/data/remote';

import { requestAssistant } from './assistant-api';
import { createHistoryRepository } from './history-repository';
import { AssistantError, type AssistantReply, type ConversationTurn } from './types';

export function assistantHistory() {
  if (!isRemote()) throw new AssistantError('SETUP_REQUIRED');
  return createHistoryRepository(remoteClient());
}

/** No provider key or medical record is sent from the application (R7). */
export async function askAssistant(message: string, history: ConversationTurn[], signal: AbortSignal): Promise<AssistantReply> {
  if (!isRemote()) throw new AssistantError('SETUP_REQUIRED');
  return requestAssistant((options) => remoteClient().functions.invoke('ai-assistant', options), message, history, signal);
}
