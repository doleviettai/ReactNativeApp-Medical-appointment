import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, StyleSheet, View } from 'react-native';

import { fmtVND } from '@/core/utils/format';
import { useSession } from '@/shared/session/session';
import { MaxContentWidth, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

import { useAssistant } from '../hooks/use-assistant';
import { MAX_MESSAGE_LENGTH, type AssistantAction, type ChatMessage, type SavedConversation } from '../model/types';

const DESTINATIONS: Record<AssistantAction, { title: string; href: Href }> = {
  booking: { title: 'Đặt lịch khám', href: '/client/booking' },
  doctors: { title: 'Xem bác sĩ', href: '/client/doctors' },
  specialties: { title: 'Xem chuyên khoa', href: '/client/specialties' },
  branches: { title: 'Chi nhánh & bản đồ', href: '/client/branches' },
  services: { title: 'Dịch vụ của tôi', href: '/client/services' },
  medications: { title: 'Đơn thuốc & nhắc thuốc', href: '/client/medications' },
  appointments: { title: 'Lịch hẹn của tôi', href: '/client/appointments' },
  payments: { title: 'Thanh toán của tôi', href: '/client/payments' },
};

const SUGGESTIONS = [
  'Tôi bị ngứa da thì đến khoa nào?',
  'Paracetamol là thuốc gì? Giá minh họa bao nhiêu?',
  'Cho tôi xem danh mục thuốc và giá minh họa',
  'Phòng khám có những chuyên khoa nào?',
  'Tìm bác sĩ Da liễu và giá khám',
  'Tôi muốn đặt lịch khám',
  'Phòng khám có những chi nhánh nào?',
  'Bảng giá dịch vụ của phòng khám',
  'Làm sao để bật nhắc uống thuốc?',
];

export function AssistantScreen() {
  const { user } = useSession();
  // Remount the chat on account changes, discarding messages and aborting the old request.
  return <AssistantChat key={user?.id ?? 'signed-out'} />;
}

function AssistantChat() {
  const chat = useAssistant();
  const theme = useTheme();
  const listStyle = useListContentStyle();
  const list = useRef<FlatList<ChatMessage>>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SavedConversation | null>(null);
  const autoScroll = useRef(true);
  const locked = chat.busy || chat.saving || chat.unsaved || chat.loadingConversation;

  async function chooseConversation(item: SavedConversation) {
    autoScroll.current = true;
    if (await chat.openConversation(item)) setShowHistory(false);
  }

  if (showHistory) return (
    <Screen>
      <View style={[styles.top, { borderBottomColor: theme.border }]}>
        <PageHeader title="Lịch sử trò chuyện" titleInBar subtitle="Các cuộc trò chuyện được lưu riêng theo tài khoản của bạn"
          action={<Button title="Về chat" variant="ghost" size="sm" onPress={() => setShowHistory(false)} />} />
      </View>
      <FlatList
        style={styles.flex}
        data={chat.conversations}
        keyExtractor={(item) => item.id}
        contentContainerStyle={listStyle}
        ListHeaderComponent={
          <View style={styles.intro}>
            <View style={styles.suggestions}>
              <Button title="Cuộc trò chuyện mới" icon="add-outline" size="sm" disabled={locked}
                onPress={() => { chat.clear(); setShowHistory(false); autoScroll.current = true; }} />
              <Button title="Làm mới" icon="refresh-outline" size="sm" variant="secondary" loading={chat.listBusy}
                onPress={() => void chat.refreshConversations()} />
            </View>
            {chat.listError ? <Notice tone="danger">{chat.listError}</Notice> : null}
            {chat.loadingConversation ? <ActivityIndicator color={theme.primary} accessibilityLabel="Đang tải cuộc trò chuyện" /> : null}
          </View>
        }
        renderItem={({ item }) => (
          <Card style={styles.intro}>
            <ThemedText type="heading" numberOfLines={2}>{item.title}</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">Cập nhật: {new Date(item.updatedAt).toLocaleString('vi-VN')}</ThemedText>
            <View style={styles.suggestions}>
              <Button title={chat.conversation?.id === item.id ? 'Tiếp tục cuộc trò chuyện' : 'Mở cuộc trò chuyện'} size="sm" icon="chatbubble-outline"
                disabled={locked} onPress={() => void chooseConversation(item)} />
              <Button title="Xóa" size="sm" variant="ghost" icon="trash-outline" disabled={locked} onPress={() => setDeleteTarget(item)} />
            </View>
          </Card>
        )}
        ListEmptyComponent={chat.listBusy ? <ActivityIndicator color={theme.primary} accessibilityLabel="Đang tải lịch sử" />
          : chat.listError ? undefined : <EmptyState icon="chatbubbles-outline" title="Chưa có cuộc trò chuyện nào"
            description="Sau khi gửi câu hỏi và nhận trả lời, cuộc trò chuyện sẽ xuất hiện ở đây." />}
        ListFooterComponent={chat.hasMoreConversations ? <Button title="Tải thêm cuộc trò chuyện" variant="secondary"
          loading={chat.listBusy} onPress={() => void chat.refreshConversations(true)} /> : undefined}
      />
      <ConfirmDialog open={!!deleteTarget} title="Xóa cuộc trò chuyện?" message="Toàn bộ câu hỏi và câu trả lời trong cuộc trò chuyện này sẽ bị xóa khỏi lịch sử. Thao tác này không thể hoàn tác."
        confirmLabel="Xóa cuộc trò chuyện" tone="danger" loading={chat.loadingConversation}
        onClose={() => { if (!chat.loadingConversation) setDeleteTarget(null); }}
        onConfirm={() => { if (deleteTarget) void chat.deleteConversation(deleteTarget).then((ok) => { if (ok) setDeleteTarget(null); }); }}>
        {chat.listError ? <Notice tone="danger">{chat.listError}</Notice> : null}
      </ConfirmDialog>
    </Screen>
  );

  return (
    <Screen>
      <View style={[styles.top, { borderBottomColor: theme.border }]}>
        <PageHeader
          title="Trợ lý AI"
          titleInBar
          subtitle={chat.conversation?.title ?? 'Tra cứu thuốc, giá minh họa và thông tin phòng khám'}
          action={<View style={styles.suggestions}>
            <Button title="Lịch sử" icon="time-outline" variant="ghost" size="sm" disabled={locked}
              onPress={() => { setShowHistory(true); void chat.refreshConversations(); }} />
            <Button title="Hỏi mới" icon="add-outline" variant="ghost" size="sm" disabled={locked} onPress={() => setConfirmClear(true)} />
          </View>}
        />
      </View>
      <FlatList
        ref={list}
        style={styles.flex}
        data={chat.messages}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <MessageBubble message={item} />}
        contentContainerStyle={[listStyle, styles.messages]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => { if (autoScroll.current) list.current?.scrollToEnd({ animated: true }); }}
        ListHeaderComponent={
          <View style={styles.intro}>
            <Notice tone="warning">Giá thuốc là dữ liệu minh họa cho bản demo, không phải giá bán hoặc tồn kho thực tế. Trợ lý cung cấp thông tin tham khảo về thuốc và phòng khám.</Notice>
            {chat.conversation ? <Notice tone="info">Nội dung và giá trong lịch sử phản ánh thời điểm trả lời. Hãy hỏi lại hoặc mở màn đặt lịch để kiểm tra thông tin hiện tại.</Notice> : null}
            {chat.hasOlderMessages && chat.conversation ? <Button title="Tải tin nhắn cũ hơn" variant="secondary" size="sm" loading={chat.loadingConversation}
              onPress={() => { autoScroll.current = false; void chat.openConversation(chat.conversation!, true); }} /> : null}
            {!chat.consented ? (
              <Card style={styles.intro}>
                <View style={styles.row}>
                  <Icon name="shield-checkmark-outline" color="primary" size={24} />
                  <ThemedText type="heading" style={styles.flex}>Trước khi bắt đầu</ThemedText>
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  Câu hỏi và tối đa 8 tin nhắn gần nhất có thể được gửi tới Google Gemini cùng danh mục bác sĩ, chuyên khoa và thuốc demo. Câu hỏi và câu trả lời sẽ được lưu trong tài khoản Supabase của bạn để mở lại ở mục Lịch sử; bạn có thể xóa từng cuộc trò chuyện. Hãy dùng dữ liệu giả khi demo, không nhập thông tin cá nhân hoặc bệnh án. Ứng dụng không tự gửi đơn thuốc hoặc hồ sơ của bạn.
                </ThemedText>
                <Button title="Tôi hiểu, bắt đầu tra cứu" onPress={() => chat.setConsented(true)} icon="chatbubble-ellipses-outline" />
              </Card>
            ) : null}
            {chat.messages.length === 1 ? (
              <View style={styles.intro}>
                <ThemedText type="label" themeColor="textSecondary">Bạn có thể thử</ThemedText>
                <View style={styles.suggestions}>
                  {SUGGESTIONS.map((text) => (
                    <Button key={text} title={text} variant="secondary" size="sm" onPress={() => chat.setDraft(text)} style={styles.suggestion} />
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        }
        ListFooterComponent={chat.busy ? (
          <View style={styles.row} accessibilityRole="progressbar" accessibilityLabel="Trợ lý đang tra cứu">
            <ActivityIndicator color={theme.primary} />
            <ThemedText type="small" themeColor="textSecondary">{chat.saving ? 'Đang lưu cuộc trò chuyện…' : 'Đang tra cứu…'}</ThemedText>
          </View>
        ) : undefined}
      />
      <View style={[styles.composer, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
        {!chat.isOnline ? <Notice tone="warning">Bạn đang ngoại tuyến. Cần Internet để hỏi trợ lý.</Notice> : null}
        {chat.unsaved ? <View style={styles.intro}>
          <Notice tone="warning">Cuộc trò chuyện chưa được lưu. Giữ màn hình này mở và thử lưu lại trước khi chuyển cuộc trò chuyện hoặc tải lại ứng dụng.</Notice>
          <Button title="Thử lưu lại" variant="secondary" size="sm" loading={chat.saving} disabled={!chat.isOnline}
            onPress={() => void chat.retrySave()} />
        </View> : null}
        {chat.error ? (
          <View style={styles.intro} accessibilityLiveRegion="polite">
            <Notice tone="danger">{chat.error}</Notice>
            {chat.retryText ? <Button title="Gửi lại câu hỏi" size="sm" variant="secondary" onPress={() => { autoScroll.current = true; void chat.send(chat.retryText, true); }} disabled={locked || !chat.isOnline} /> : null}
          </View>
        ) : null}
        <View style={styles.inputRow}>
          <View style={styles.flex}>
            <TextField
              value={chat.draft}
              onChangeText={chat.setDraft}
              placeholder="Nhập tên thuốc, bác sĩ hoặc câu hỏi về phòng khám…"
              accessibilityLabel="Câu hỏi cho trợ lý AI"
              multiline
              maxLength={MAX_MESSAGE_LENGTH}
              editable={chat.consented && !locked}
              style={styles.input}
            />
          </View>
          <Button title="Gửi" icon="send-outline" onPress={() => { autoScroll.current = true; void chat.send(); }} loading={chat.busy}
            disabled={locked || !chat.consented || !chat.isOnline || !chat.draft.trim()} />
        </View>
        <ThemedText type="caption" themeColor="textTertiary">
          {chat.draft.length}/{MAX_MESSAGE_LENGTH} · Thông tin tham khảo, không chẩn đoán hoặc kê đơn.
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {chat.saving ? 'Đang lưu…' : chat.unsaved ? 'Chưa lưu lịch sử' : chat.conversation ? 'Đã lưu vào lịch sử tài khoản' : 'Cuộc trò chuyện sẽ được lưu sau khi có câu trả lời.'}
        </ThemedText>
      </View>
      <ConfirmDialog
        open={confirmClear}
        title="Bắt đầu cuộc trò chuyện mới?"
        message="Cuộc trò chuyện đã lưu vẫn nằm trong Lịch sử. Bạn sẽ bắt đầu một cuộc trò chuyện mới."
        confirmLabel="Hỏi mới"
        onClose={() => setConfirmClear(false)}
        onConfirm={() => { chat.clear(); autoScroll.current = true; setConfirmClear(false); }}
      />
    </Screen>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const theme = useTheme();
  const toast = useToast();
  const isUser = message.role === 'user';

  async function openSource(url: string) {
    try { await Linking.openURL(url); } catch { toast({ tone: 'error', title: 'Không mở được nguồn tham khảo. Vui lòng thử lại.' }); }
  }

  return (
    <View style={[styles.bubble, isUser ? styles.user : styles.assistant, { backgroundColor: isUser ? theme.primarySoft : theme.surface, borderColor: theme.border }]}>
      <ThemedText type="caption" themeColor={isUser ? 'primary' : 'textSecondary'}>{isUser ? 'Bạn' : 'Trợ lý ClinicCare'}</ThemedText>
      <ThemedText selectable>{message.text}</ThemedText>
      {message.reply?.catalog ? <ThemedText type="caption" themeColor="textSecondary" selectable>
        Nguồn: catalog ứng dụng · Tra cứu: {new Date(message.reply.catalog.retrieved_at).toLocaleString('vi-VN')}
        {message.reply.catalog.items.length ? '\nMã bản ghi: ' + message.reply.catalog.items.map((item) => item.category + '/' + item.id).join(', ') : ''}
        {message.reply.catalog.partial ? '\nĐang tra cứu một phần danh mục.' : ''}
      </ThemedText> : null}
      {message.reply?.specialties.map((specialty) => (
        <View key={specialty.id} style={[styles.medicine, { borderColor: theme.border, backgroundColor: theme.surfaceSubtle }]}>
          <ThemedText type="heading">{specialty.name}</ThemedText>
          <Button title={'Xem bác sĩ — ' + specialty.name} iconRight="arrow-forward-outline" variant="soft" size="sm"
            onPress={() => router.push({ pathname: '/client/doctors', params: { specialty: specialty.id } })} />
        </View>
      ))}
      {message.reply?.doctors.map((doctor) => (
        <View key={doctor.id} style={[styles.medicine, { borderColor: theme.border, backgroundColor: theme.surfaceSubtle }]}>
          <ThemedText type="heading">{doctor.name}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">{doctor.specialtyName}</ThemedText>
          <ThemedText type="heading" themeColor="primary">{doctor.consultationFeeVnd === null ? 'Chưa cập nhật giá khám' : fmtVND(doctor.consultationFeeVnd)}</ThemedText>
          <Button title="Đặt lịch với bác sĩ" accessibilityLabel={'Đặt lịch với bác sĩ ' + doctor.name} icon="calendar-outline" size="sm"
            onPress={() => router.navigate({ pathname: '/client/booking', params: { doctorId: doctor.id } })} />
        </View>
      ))}
      {message.reply?.medicines.map((medicine) => (
        <View key={medicine.id} style={[styles.medicine, { borderColor: theme.border, backgroundColor: theme.surfaceSubtle }]}>
          <ThemedText type="heading">{medicine.name} {medicine.strength}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">Hoạt chất: {medicine.ingredient} · {medicine.unit}</ThemedText>
          <ThemedText type="heading" themeColor="primary">{fmtVND(medicine.priceVnd)}/{medicine.unit} — giá minh họa</ThemedText>
          <ThemedText type="small">{medicine.summary}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">Giá giả định cho demo; chưa xác nhận đang bán hoặc còn hàng. Hàm lượng trên thẻ không phải liều dùng.</ThemedText>
          <Button title={'Nguồn thông tin thuốc: ' + medicine.sourceLabel} icon="open-outline" variant="ghost" size="sm" onPress={() => void openSource(medicine.sourceUrl)} />
        </View>
      ))}
      {message.reply?.actions.length ? (
        <View style={styles.suggestions}>
          {message.reply.actions.map((action) => (
            <Button key={action} title={DESTINATIONS[action].title} iconRight="arrow-forward-outline" variant="soft" size="sm" onPress={() => router.push(DESTINATIONS[action].href)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', padding: Spacing.lg, borderBottomWidth: 1 },
  messages: { gap: Spacing.md, paddingBottom: Spacing.lg },
  intro: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  suggestion: { maxWidth: '100%' },
  bubble: { maxWidth: 800, padding: Spacing.lg, borderWidth: 1, borderRadius: Radius.md, gap: Spacing.md },
  user: { alignSelf: 'flex-end' },
  assistant: { alignSelf: 'flex-start', width: '100%' },
  medicine: { borderWidth: 1, borderRadius: Radius.sm, padding: Spacing.md, gap: Spacing.sm },
  composer: { alignSelf: 'center', width: '100%', maxWidth: MaxContentWidth, padding: Spacing.md, gap: Spacing.sm, borderTopWidth: 1 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  input: { minHeight: 48, maxHeight: 110 },
});
