import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import type { PatientBilling } from '@/core/data/payment-repository';
import { feeOf, isHeld, onlinePaymentOn, openFeeCharge, orderStage, sum } from '@/core/domain/payment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { fmtClock, fmtVND } from '@/core/utils/format';
import { useBillingAction } from '@/features/billing/hooks/use-billing';
import { visitMoney } from '@/features/billing/model/billing';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { PaymentBadge } from '@/shared/ui/payment-badge';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

export const openPayment = (paymentId: string) => router.push({ pathname: '/client/payment', params: { id: paymentId } });

/** Money part of a patient's appointment card: the fee, what is left, services and refunds. */
export function VisitPayment({ view, billing }: { view: AppointmentView; billing: PatientBilling | undefined }) {
  const toast = useToast();
  const pay = useBillingAction('payFee');
  const { appointment: a } = view;
  const money = visitMoney(view, billing?.payments ?? [], billing?.orders ?? []);
  const held = isHeld(a);
  const closed = a.status === 'cancelled' || a.status === 'no_show';
  const online = !!billing && onlinePaymentOn(billing.settings);
  const heldCharge = held && billing ? openFeeCharge(a.id, billing.payments) : undefined;
  const waiting = money.orders.filter((o) => orderStage(o) === 'waiting_answer').length;
  const refund = sum(money.refunds.map((p) => p.refund_due ?? 0));

  async function payFee() {
    const result = await pay.run(a.id);
    if (result.ok) openPayment(result.value);
    else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
  }

  return (
    <View style={styles.gap}>
      <View style={styles.row}>
        <Icon name="cash-outline" size={17} color="textTertiary" />
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
          Phí khám {fmtVND(feeOf(view))}
          {money.paid > 0 && money.left > 0 && !closed ? ` · Còn ${fmtVND(money.left)}` : ''}
        </ThemedText>
        <PaymentBadge appointment={a} />
      </View>

      {money.feeReported ? (
        <Notice tone="info" title="Đang kiểm tra chuyển khoản">
          Phòng khám sẽ báo cho bạn khi nhận được {fmtVND(money.feeReported.amount)}.
        </Notice>
      ) : heldCharge && a.hold_expires_at ? (
        <>
          <Notice tone="warning" title={`Chỗ được giữ đến ${fmtClock(a.hold_expires_at)}`}>
            Thanh toán {fmtVND(heldCharge.amount)} trước giờ này để giữ lịch.
          </Notice>
          <Button title="Thanh toán ngay" icon="qr-code-outline" size="lg" onPress={() => openPayment(heldCharge.id)} fullWidth />
        </>
      ) : online && !closed && !held && money.left > 0 ? (
        <Button
          title={money.paid > 0 ? `Trả nốt ${fmtVND(money.left)}` : 'Trả phí khám bằng chuyển khoản'}
          icon="qr-code-outline"
          variant="soft"
          loading={pay.busy}
          onPress={payFee}
          fullWidth
        />
      ) : null}

      {refund > 0 ? (
        <Notice tone="success" title={`Bạn sẽ được hoàn ${fmtVND(refund)}`}>
          {money.refunds.every((p) => p.refund_account)
            ? 'Phòng khám đã có tài khoản nhận tiền của bạn.'
            : 'Mở mục Thanh toán để gửi tài khoản nhận tiền.'}
        </Notice>
      ) : null}
      {refund > 0 && money.refunds.some((p) => !p.refund_account) ? (
        <Button title="Gửi tài khoản nhận tiền" icon="card-outline" variant="secondary" onPress={() => router.push('/client/payments')} fullWidth />
      ) : null}

      {money.orders.length > 0 ? (
        <Button
          title={
            waiting > 0
              ? `Xem ${waiting} dịch vụ bác sĩ đề nghị`
              : money.serviceCharge && !money.serviceCharge.reported_at
                ? `Trả tiền dịch vụ ${fmtVND(money.serviceCharge.amount)}`
                : `Dịch vụ kỹ thuật (${money.orders.length})`
          }
          icon="flask-outline"
          variant={waiting > 0 || (money.serviceCharge && !money.serviceCharge.reported_at) ? 'primary' : 'secondary'}
          onPress={() => router.push({ pathname: '/client/services', params: { id: a.id } })}
          fullWidth
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
  flex: { flex: 1, minWidth: 140 },
});
