import { useEffect, useRef, useState } from 'react';

import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';

import { askAssistant, assistantHistory } from '../model/assistant-service';
import { conversationContext, conversationKey } from '../model/conversation-history';
import { AssistantError, MAX_MESSAGE_LENGTH, type AssistantErrorCode, type ChatMessage, type ConversationCursor, type PendingExchange, type SavedConversation } from '../model/types';

const ERRORS: Record<AssistantErrorCode, string> = {
  SETUP_REQUIRED: 'Trợ lý chưa được kích hoạt. Vui lòng liên hệ quản trị viên phòng khám.',
  HISTORY_SETUP_REQUIRED: 'Chưa bật lưu lịch sử. Cần chạy file 05_ai_conversation_history.sql trong Supabase.',
  SIGN_IN_REQUIRED: 'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.',
  PATIENT_REQUIRED: 'Trợ lý AI chỉ dành cho tài khoản bệnh nhân.',
  SERVER_PERMISSION_ERROR: 'Máy chủ chưa cấp đủ quyền cho trợ lý hoặc lưu lịch sử. Quản trị viên cần chạy bản sửa 06_restore_ai_rpc_permissions.sql; đăng nhập lại không sửa được lỗi quyền này.',
  RATE_LIMITED: 'Đã đạt giới hạn lượt hỏi. Hãy chờ một phút rồi thử lại; nếu vẫn lỗi, kiểm tra hạn mức trong Google AI Studio.',
  PROVIDER_QUOTA: 'Google Gemini đang chặn yêu cầu do hạn mức sử dụng. Quản trị viên cần kiểm tra Usage / Rate limits của project Google AI Studio.',
  TIMEOUT: 'Yêu cầu đã quá thời gian chờ. Máy chủ hoặc Gemini phản hồi chậm; lỗi này chưa xác nhận là hết hạn mức. Vui lòng thử lại sau.',
  NETWORK_ERROR: 'Ứng dụng chưa nhận được phản hồi từ máy chủ trợ lý. Kiểm tra mạng trên thiết bị rồi thử lại.',
  INVALID_RESPONSE: 'Trợ lý trả về dữ liệu không hợp lệ. Bạn có thể thử lại câu hỏi.',
  UNAVAILABLE: 'Trợ lý tạm thời chưa trả lời được. Vui lòng thử lại sau.',
};
const errorText = (error: unknown) => ERRORS[error instanceof AssistantError ? error.code : 'NETWORK_ERROR'];

const welcome = (): ChatMessage => ({
  id: 'welcome', role: 'assistant',
  text: 'Xin chào! Mình là trợ lý AI ClinicCare. Mình có thể tra cứu thông tin thuốc và giá minh họa, tìm chuyên khoa, bác sĩ, giá khám, dịch vụ, chi nhánh và hướng dẫn đặt lịch, nhắc thuốc.\n\nBạn muốn tìm thuốc hoặc thông tin phòng khám nào?',
});

export function useAssistant() {
  const { user } = useSession();
  const { isOnline } = useOffline();
  const [messages, setMessages] = useState<ChatMessage[]>([welcome()]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [error, setError] = useState('');
  const [retryText, setRetryText] = useState('');
  const [consented, setConsented] = useState(false);
  const [conversation, setConversation] = useState<SavedConversation | null>(null);
  const [conversations, setConversations] = useState<SavedConversation[]>([]);
  const [listBusy, setListBusy] = useState(true);
  const [listError, setListError] = useState('');
  const [cursor, setCursor] = useState<ConversationCursor | null>(null);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const listController = useRef<AbortController | null>(null);
  const currentKey = useRef(conversationKey());
  const pending = useRef<PendingExchange | null>(null);
  const failed = useRef<{ text: string; requestKey: string } | null>(null);
  const messageRef = useRef<ChatMessage[]>([welcome()]);
  const serial = useRef(0);

  useEffect(() => {
    const active = new AbortController();
    listController.current = active;
    Promise.resolve().then(() => assistantHistory().list(user?.id ?? '', active.signal)).then((page) => {
      if (listController.current !== active) return;
      setConversations(page.items); setCursor(page.next);
    }).catch((caught) => {
      if (!active.signal.aborted && listController.current === active) setListError(errorText(caught));
    }).finally(() => {
      if (listController.current === active) { listController.current = null; setListBusy(false); }
    });
    return () => {
      active.abort(); controller.current?.abort(); controller.current = null;
      listController.current?.abort(); listController.current = null;
    };
  }, [user?.id]);

  function publish(next: ChatMessage[]) { messageRef.current = next; setMessages(next); }

  async function refreshConversations(more = false) {
    if (!user || (more && !cursor)) return;
    listController.current?.abort();
    const active = new AbortController(); listController.current = active;
    setListBusy(true); setListError('');
    try {
      const page = await assistantHistory().list(user.id, active.signal, more ? cursor ?? undefined : undefined);
      if (listController.current !== active) return;
      setConversations((current) => more ? [...current, ...page.items.filter((item) => !current.some((c) => c.id === item.id))] : page.items);
      setCursor(page.next);
    } catch (caught) {
      if (listController.current === active && !active.signal.aborted) setListError(errorText(caught));
    } finally {
      if (listController.current === active) { listController.current = null; setListBusy(false); }
    }
  }

  async function persist(exchange: PendingExchange, active: AbortController) {
    setSaving(true);
    try {
      const saved = await assistantHistory().save(exchange, active.signal);
      if (controller.current !== active) return;
      // Invalidate a read begun before the write, so stale results cannot hide the new conversation.
      listController.current?.abort(); listController.current = null; setListBusy(false);
      setConversation(saved); pending.current = null; setUnsaved(false);
      setConversations((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setListError('');
    } catch (caught) {
      if (controller.current !== active || active.signal.aborted) return;
      pending.current = exchange; setUnsaved(true);
      setError('Đã có câu trả lời nhưng CHƯA LƯU vào lịch sử. ' + errorText(caught));
    } finally { if (controller.current === active) setSaving(false); }
  }

  async function retrySave() {
    if (!pending.current || controller.current) return;
    if (!isOnline) { setError('Cần Internet để lưu cuộc trò chuyện.'); return; }
    const active = new AbortController(); controller.current = active;
    setError('');
    try { await persist(pending.current, active); }
    finally { if (controller.current === active) controller.current = null; }
  }

  async function send(value = draft, retry = false) {
    const text = value.trim();
    if (!text || controller.current || pending.current || !consented) return;
    if (!isOnline) { setError('Bạn đang ngoại tuyến. Cần Internet để hỏi trợ lý AI.'); return; }
    if (text.length > MAX_MESSAGE_LENGTH) { setError('Mỗi câu hỏi tối đa ' + MAX_MESSAGE_LENGTH + ' ký tự.'); return; }
    if (!user) { setError(ERRORS.SIGN_IN_REQUIRED); return; }
    const requestKey = retry && failed.current?.text === text ? failed.current.requestKey : conversationKey();
    const active = new AbortController();
    controller.current = active;
    setBusy(true);
    setError('');
    setRetryText('');
    if (!retry) {
      publish([...messageRef.current, { id: 'local-u-' + ++serial.current, role: 'user', text }]);
      setDraft('');
    }
    try {
      const reply = await askAssistant(text, conversationContext(messageRef.current), active.signal);
      if (controller.current !== active) return;
      failed.current = null;
      publish([...messageRef.current, { id: 'local-a-' + ++serial.current, role: 'assistant', text: reply.text, reply }]);
      const exchange = { conversationKey: currentKey.current, requestKey, question: text, reply };
      pending.current = exchange;
      await persist(exchange, active);
    } catch (caught) {
      if (controller.current !== active || active.signal.aborted) return;
      setError(errorText(caught));
      setRetryText(text); failed.current = { text, requestKey };
    } finally {
      if (controller.current === active) { controller.current = null; setBusy(false); }
    }
  }

  function clear() {
    if (controller.current || pending.current) return;
    currentKey.current = conversationKey(); failed.current = null;
    setConversation(null); setBefore(null); publish([welcome()]);
    setDraft('');
    setError('');
    setRetryText('');
    setBusy(false);
  }

  async function openConversation(item: SavedConversation, older = false): Promise<boolean> {
    if (controller.current || pending.current) return false;
    if (!isOnline) { setListError('Cần Internet để tải lịch sử trò chuyện.'); return false; }
    const active = new AbortController(); controller.current = active;
    setLoadingConversation(true); setListError(''); setError('');
    try {
      const page = await assistantHistory().messages(item.id, active.signal, older ? before ?? undefined : undefined);
      if (controller.current !== active) return false;
      publish(older ? [...page.messages, ...messageRef.current] : page.messages.length ? page.messages : [welcome()]);
      setConversation(item); currentKey.current = item.clientKey; setBefore(page.before);
      if (!older) { setDraft(''); setRetryText(''); failed.current = null; }
      return true;
    } catch (caught) {
      if (controller.current === active && !active.signal.aborted) {
        if (older) setError(errorText(caught)); else setListError(errorText(caught));
      }
      return false;
    } finally {
      if (controller.current === active) { controller.current = null; setLoadingConversation(false); }
    }
  }

  async function deleteConversation(item: SavedConversation): Promise<boolean> {
    if (!user || controller.current || pending.current) return false;
    const active = new AbortController(); controller.current = active;
    setLoadingConversation(true); setListError('');
    try {
      await assistantHistory().remove(item.id, user.id, active.signal);
      if (controller.current !== active) return false;
      listController.current?.abort(); listController.current = null; setListBusy(false);
      setConversations((current) => current.filter((c) => c.id !== item.id));
      if (conversation?.id === item.id) {
        currentKey.current = conversationKey(); publish([welcome()]); setConversation(null); setBefore(null);
        setDraft(''); setError(''); setRetryText(''); failed.current = null;
      }
      return true;
    } catch (caught) {
      if (controller.current === active && !active.signal.aborted) setListError(errorText(caught));
      return false;
    } finally {
      if (controller.current === active) { controller.current = null; setLoadingConversation(false); }
    }
  }

  return { messages, draft, setDraft, busy, saving, unsaved, error, retryText, consented, setConsented, isOnline, send, clear, retrySave,
    conversation, conversations, listBusy, listError, hasMoreConversations: !!cursor, refreshConversations,
    loadingConversation, openConversation, deleteConversation, hasOlderMessages: !!before };
}
