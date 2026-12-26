import { StyleSheet, View } from 'react-native';

import { transferContent } from '@/core/domain/payment-rules';
import type { Payment } from '@/core/domain/types';
import { fmtDateTime, fmtVND } from '@/core/utils/format';
import { owesRefund, paymentGroup } from '@/features/billing/model/billing';
import { PAYMENT_METHOD_LABEL, PAYMENT_TYPE_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { ThemedText } from '@/shared/ui/themed-text';

/** Payments of one visit for administrators. A paid amount can always be refunded, with a note. */
export function PaymentList({ payments, onRefund }: { payments: readonly Payment[]; onRefund: (payment: Payment) => void }) {
  return (
    <View style={styles.list}>
      {payments.map((p) => {
        const group = paymentGroup(p);
        const state =
          p.status === 'refunded'
            ? `Đã hoàn ${fmtVND(p.refunded_amount)}`
            : group === 'todo'
              ? 'Chờ thanh toán'
              : group === 'checking'
                ? `Chờ kiểm tra · ${transferContent(p.id)}`
                : group === 'closed'
                  ? 'Đã đóng, chưa nhận tiền'
                  : `${PAYMENT_METHOD_LABEL[p.method]} · ${fmtDateTime(p.paid_at)}${p.refunded_amount > 0 ? ` · Đã hoàn ${fmtVND(p.refunded_amount)}` : ''}`;
        return (
          <View key={p.id} style={styles.row}>
            <View style={styles.flex}>
              <ThemedText type="smallBold">
                {PAYMENT_TYPE_LABEL[p.payment_type]} · {fmtVND(p.amount)}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {state}
              </ThemedText>
              {owesRefund(p) ? (
                <ThemedText type="smallBold" themeColor="danger">
                  Cần hoàn {fmtVND(p.refund_due)}
                </ThemedText>
              ) : null}
            </View>
            {p.status === 'paid' ? (
              <Button
                title="Hoàn tiền"
                size="sm"
                variant={owesRefund(p) ? 'primary' : 'ghost'}
                onPress={() => onRefund(p)}
                accessibilityLabel={`Hoàn tiền ${PAYMENT_TYPE_LABEL[p.payment_type]}`}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  flex: { flex: 1, gap: 2 },
});
