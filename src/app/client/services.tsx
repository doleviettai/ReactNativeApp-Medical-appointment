import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { onlinePaymentOn, orderStage, sum } from '@/core/domain/payment-rules';
import type { ServiceOrder } from '@/core/domain/types';
import { fmtDate, fmtVND } from '@/core/utils/format';
import { useBillingAction, usePatientBilling } from '@/features/billing/hooks/use-billing';
import { visitMoney } from '@/features/billing/model/billing';
import { ERROR_MESSAGE, ORDER_STAGE_META } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Answer = 'accept' | 'decline';

/** Services the doctor ordered (`?id=` appointment): the patient answers each one, then pays. */
export default function ServicesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const toast = useToast();
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = usePatientBilling();
  const decide = useBillingAction('decideServices');
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [dropping, setDropping] = useState<ServiceOrder | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const view = data.appointments.find((v) => v.appointment.id === id);
  if (!view) {
    return (
      <Screen scroll narrow>
        <EmptyState icon="flask-outline" title="Không tìm thấy lịch hẹn" />
      </Screen>
    );
  }

  const { orders, serviceCharge } = visitMoney(view, data.payments, data.orders);
  const waiting = orders.filter((o) => orderStage(o) === 'waiting_answer');
  const answered = waiting.filter((o) => answers[o.id]);
  const accepted = waiting.filter((o) => answers[o.id] === 'accept');
  const total = sum(accepted.map((o) => o.price));
  const online = onlinePaymentOn(data.settings);

  async function send(accept: string[], decline: string[]) {
    const result = await decide.run(id, { accept, decline });
    setDropping(null);
    if (!result.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    setAnswers({});
    toast({ tone: 'success', title: 'Đã gửi trả lời cho bác sĩ' });
  }

  const footer = waiting.length ? (
    <View style={[styles.bar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
      <View style={styles.top}>
        <ThemedText type="small" themeColor="textSecondary">
          Tổng dịch vụ đồng ý
        </ThemedText>
        <ThemedText type="heading">{fmtVND(total)}</ThemedText>
      </View>
      <Button
        title={answered.length < waiting.length ? `Còn ${waiting.length - answered.length} dịch vụ chưa chọn` : 'Gửi trả lời'}
        size="lg"
        icon={answered.length < waiting.length ? undefined : 'checkmark'}
        disabled={answered.length < waiting.length}
        loading={decide.busy && !dropping}
        onPress={() => send(accepted.map((o) => o.id), waiting.filter((o) => answers[o.id] === 'decline').map((o) => o.id))}
        fullWidth
      />
    </View>
  ) : serviceCharge ? (
    <View style={[styles.bar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
      {serviceCharge.reported_at ? (
        <Notice tone="info" title="Đang kiểm tra chuyển khoản">
          Phòng khám sẽ báo khi nhận được {fmtVND(serviceCharge.amount)}.
        </Notice>
      ) : online ? (
        <>
          <Button
            title={`Thanh toán ${fmtVND(serviceCharge.amount)}`}
            size="lg"
            icon="qr-code-outline"
            onPress={() => router.push({ pathname: '/client/payment', params: { id: serviceCharge.id } })}
            fullWidth
          />
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            Hoặc trả tại quầy. Dịch vụ được làm sau khi đã trả tiền.
          </ThemedText>
        </>
      ) : (
        <Notice tone="info" title={`Trả ${fmtVND(serviceCharge.amount)} tại quầy`}>
          Dịch vụ được làm sau khi đã trả tiền.
        </Notice>
      )}
    </View>
  ) : null;

  return (
    <Screen narrow>
      <FlatList
        data={orders}
        keyExtractor={(o) => o.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        ListHeaderComponent={
          <View style={styles.gap}>
            <ThemedText type="small" themeColor="textSecondary">
              {view.doctor.profile.full_name} · Lịch hẹn #{id} · {fmtDate(view.slot.slot_date)}
            </ThemedText>
            {waiting.length ? (
              <ThemedText>Bác sĩ đề nghị làm thêm các dịch vụ dưới đây. Bạn chọn từng dịch vụ. Có gì chưa rõ, hãy hỏi bác sĩ trước khi chọn.</ThemedText>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const stage = orderStage(item);
          const answer = answers[item.id];
          return (
            <Card style={styles.card}>
              <View style={styles.top}>
                <ThemedText type="heading" style={styles.flex}>
                  {item.name}
                </ThemedText>
                <ThemedText type="heading" themeColor="primary">
                  {item.price === 0 ? 'Miễn phí' : fmtVND(item.price)}
                </ThemedText>
              </View>
              {stage === 'waiting_answer' ? (
                <View style={styles.answers} accessibilityRole="radiogroup" accessibilityLabel={item.name}>
                  <Button
                    title="Đồng ý"
                    icon={answer === 'accept' ? 'checkmark-circle' : undefined}
                    variant={answer === 'accept' ? 'success' : 'secondary'}
                    size="lg"
                    onPress={() => setAnswers((all) => ({ ...all, [item.id]: 'accept' }))}
                    accessibilityLabel={`Đồng ý làm ${item.name}`}
                    style={styles.flex}
                  />
                  <Button
                    title="Không làm"
                    icon={answer === 'decline' ? 'close-circle' : undefined}
                    variant={answer === 'decline' ? 'danger' : 'secondary'}
                    size="lg"
                    onPress={() => setAnswers((all) => ({ ...all, [item.id]: 'decline' }))}
                    accessibilityLabel={`Không làm ${item.name}`}
                    style={styles.flex}
                  />
                </View>
              ) : (
                <View style={styles.top}>
                  <Chip {...ORDER_STAGE_META[stage]} />
                  {stage === 'waiting_payment' && !serviceCharge?.reported_at ? (
                    <Button title="Đổi ý, không làm" size="sm" variant="ghost" onPress={() => setDropping(item)} />
                  ) : null}
                </View>
              )}
            </Card>
          );
        }}
        ListEmptyComponent={<EmptyState icon="flask-outline" title="Chưa có dịch vụ nào" description="Khi bác sĩ đề nghị dịch vụ, bạn sẽ nhận được thông báo." />}
      />
      {footer}
      <ConfirmDialog
        open={!!dropping}
        title="Không làm dịch vụ này?"
        message={dropping ? `${dropping.name} (${fmtVND(dropping.price)}) sẽ được bỏ khỏi khoản cần trả.` : undefined}
        confirmLabel="Không làm"
        cancelLabel="Giữ lại"
        tone="danger"
        loading={decide.busy}
        onClose={() => setDropping(null)}
        onConfirm={() => dropping && send([], [dropping.id])}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.sm },
  center: { textAlign: 'center' },
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  answers: { flexDirection: 'row', gap: Spacing.sm },
  bar: { borderTopWidth: 1, padding: Spacing.lg, gap: Spacing.sm },
});
