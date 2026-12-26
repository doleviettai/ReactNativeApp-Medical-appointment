import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import type { AppointmentView, Payment } from '@/core/domain/types';
import { fmtDate, fmtDateTime, fmtVND } from '@/core/utils/format';
import { useBillingAction, usePatientBilling } from '@/features/billing/hooks/use-billing';
import { paymentGroup, sortPayments, type PaymentGroup } from '@/features/billing/model/billing';
import { ERROR_MESSAGE, PAYMENT_METHOD_LABEL, PAYMENT_TYPE_LABEL, REFUND_REASON_LABEL } from '@/shared/i18n/vi';
import { Spacing, type StatusTone } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const GROUP: Record<PaymentGroup, { label: string; tone: StatusTone }> = {
  todo: { label: 'Chưa thanh toán', tone: 'warning' },
  checking: { label: 'Đang kiểm tra', tone: 'info' },
  refund: { label: 'Chờ hoàn tiền', tone: 'purple' },
  done: { label: 'Đã nhận tiền', tone: 'success' },
  closed: { label: 'Đã đóng', tone: 'neutral' },
};

/** Every charge of the patient; the ones that need an answer come first. */
export default function PaymentsScreen() {
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = usePatientBilling();
  const [refund, setRefund] = useState<Payment | null>(null);
  const views = new Map(data?.appointments.map((v) => [v.appointment.id, v]));

  return (
    <Screen narrow>
      <FlatList
        data={sortPayments(data?.payments ?? [])}
        keyExtractor={(p) => p.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reload} />}
        ListHeaderComponent={<PageHeader titleInBar title="Thanh toán" subtitle="Tiền khám, dịch vụ và các khoản hoàn lại" />}
        renderItem={({ item }) => <PaymentCard payment={item} view={views.get(item.appointment_id)} onRefundAccount={() => setRefund(item)} />}
        ListEmptyComponent={
          error ? (
            <ErrorState onRetry={reload} />
          ) : !data ? (
            <SkeletonList count={3} height={120} />
          ) : (
            <EmptyState icon="card-outline" title="Chưa có khoản thanh toán nào" description="Bạn có thể trả tiền tại phòng khám khi đến khám." />
          )
        }
      />
      {refund ? <RefundAccountDialog payment={refund} onClose={() => setRefund(null)} /> : null}
    </Screen>
  );
}

function PaymentCard({ payment: p, view, onRefundAccount }: { payment: Payment; view: AppointmentView | undefined; onRefundAccount: () => void }) {
  const group = paymentGroup(p);
  const meta = p.status === 'refunded' ? { label: 'Đã hoàn tiền', tone: 'neutral' as const } : GROUP[group];
  const open = () => router.push({ pathname: '/client/payment', params: { id: p.id } });
  return (
    <Card style={styles.card}>
      <View style={styles.top}>
        <ThemedText type="heading">{PAYMENT_TYPE_LABEL[p.payment_type]}</ThemedText>
        <Chip label={meta.label} tone={meta.tone} />
      </View>
      <ThemedText type="number">{fmtVND(p.amount)}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Lịch hẹn #{p.appointment_id}
        {view ? ` · ${view.doctor.profile.full_name} · ${fmtDate(view.slot.slot_date)}` : ''}
      </ThemedText>
      {p.paid_at ? (
        <ThemedText type="small" themeColor="textSecondary">
          Nhận lúc {fmtDateTime(p.paid_at)} · {PAYMENT_METHOD_LABEL[p.method]}
        </ThemedText>
      ) : null}
      {p.refunded_amount > 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          Đã hoàn {fmtVND(p.refunded_amount)}
          {p.refunded_at ? ` lúc ${fmtDateTime(p.refunded_at)}` : ''}
        </ThemedText>
      ) : null}
      {group === 'refund' ? (
        <>
          <ThemedText type="smallBold">
            Bạn sẽ được hoàn {fmtVND(p.refund_due)}
            {p.refund_reason ? ` · ${REFUND_REASON_LABEL[p.refund_reason]}` : ''}
          </ThemedText>
          {p.refund_account ? (
            <ThemedText type="small" themeColor="textSecondary">
              Tài khoản nhận tiền: {p.refund_account}
            </ThemedText>
          ) : null}
          <Button
            title={p.refund_account ? 'Sửa tài khoản nhận tiền' : 'Gửi tài khoản nhận tiền'}
            icon="card-outline"
            variant={p.refund_account ? 'secondary' : 'primary'}
            onPress={onRefundAccount}
            fullWidth
          />
        </>
      ) : null}
      {group === 'todo' ? <Button title="Thanh toán" icon="qr-code-outline" onPress={open} fullWidth /> : null}
      {group === 'checking' || group === 'closed' ? <Button title="Xem chi tiết" variant="secondary" onPress={open} fullWidth /> : null}
    </Card>
  );
}

function RefundAccountDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const toast = useToast();
  const save = useBillingAction('setRefundAccount');
  const [account, setAccount] = useState(payment.refund_account ?? '');
  return (
    <ConfirmDialog
      open
      title="Tài khoản nhận tiền hoàn"
      message={`Phòng khám sẽ chuyển ${fmtVND(payment.refund_due)} vào tài khoản này.`}
      confirmLabel="Gửi"
      confirmDisabled={account.trim().length < 8}
      loading={save.busy}
      onClose={onClose}
      onConfirm={async () => {
        const result = await save.run(payment.id, account);
        if (result.ok) toast({ tone: 'success', title: 'Đã gửi tài khoản nhận tiền' });
        else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
        onClose();
      }}>
      <TextField
        label="Ngân hàng, số tài khoản, tên chủ tài khoản"
        placeholder="Ví dụ: Vietcombank 0123456789 NGUYEN VAN A"
        value={account}
        onChangeText={setAccount}
        maxLength={200}
        multiline
      />
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.sm },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, flexWrap: 'wrap' },
});
