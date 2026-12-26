import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppointmentView, Payment, PaymentMethod } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useBillingAction } from '@/features/billing/hooks/use-billing';
import { groupAmount, parseAmount } from '@/features/billing/model/billing';
import { ERROR_MESSAGE, PAYMENT_METHOD_LABEL, PAYMENT_TYPE_LABEL, REFUND_REASON_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { InfoBox } from '@/shared/ui/misc';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const DESK_METHODS: PaymentMethod[] = ['cash', 'bank_transfer', 'card'];

/** Money received at the desk: the unpaid consultation fee, or one existing charge. */
export type CollectTarget = { view: AppointmentView; amount: number; charge?: Payment };

export function CollectDialog({ target, onClose }: { target: CollectTarget; onClose: () => void }) {
  const toast = useToast();
  const collectFee = useBillingAction('adminCollectFee');
  const receive = useBillingAction('adminReceivePayment');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const { view, amount, charge } = target;
  return (
    <ConfirmDialog
      open
      title={`Thu ${fmtVND(amount)}`}
      message={`${PAYMENT_TYPE_LABEL[charge?.payment_type ?? 'consultation']} · ${view.patient.full_name} · Lịch hẹn #${view.appointment.id}`}
      confirmLabel="Đã nhận tiền"
      tone="success"
      loading={collectFee.busy || receive.busy}
      onClose={onClose}
      onConfirm={async () => {
        const result = charge ? await receive.run(charge.id, method) : await collectFee.run(view.appointment.id, method);
        if (result.ok) toast({ tone: 'success', title: `Đã thu ${fmtVND(amount)}`, description: PAYMENT_METHOD_LABEL[method] });
        else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
        onClose();
      }}>
      <View style={styles.methods}>
        {DESK_METHODS.map((id) => (
          <FilterChip key={id} label={PAYMENT_METHOD_LABEL[id]} selected={id === method} onPress={() => setMethod(id)} />
        ))}
      </View>
    </ConfirmDialog>
  );
}

/** A transfer reported by the patient: found in the bank statement, or not. */
export function TransferDialog({ payment, view, found, onClose }: { payment: Payment; view: AppointmentView; found: boolean; onClose: () => void }) {
  const toast = useToast();
  const receive = useBillingAction('adminReceivePayment');
  const reject = useBillingAction('adminRejectTransfer');
  const [note, setNote] = useState('');
  const closed = view.appointment.status === 'cancelled' || view.appointment.status === 'no_show';
  return (
    <ConfirmDialog
      open
      title={found ? `Đã nhận ${fmtVND(payment.amount)}?` : 'Chưa thấy tiền về?'}
      message={
        found
          ? closed
            ? 'Lịch hẹn này đã đóng. Khoản tiền sẽ chuyển sang mục “Cần hoàn”.'
            : 'Chỉ xác nhận khi đã thấy khoản tiền trong sao kê ngân hàng.'
          : `${view.patient.full_name} sẽ nhận được thông báo và có thể báo lại.`
      }
      confirmLabel={found ? 'Đã nhận tiền' : 'Báo chưa nhận'}
      tone={found ? 'success' : 'danger'}
      confirmDisabled={!found && !note.trim()}
      loading={receive.busy || reject.busy}
      onClose={onClose}
      onConfirm={async () => {
        const result = found ? await receive.run(payment.id, 'bank_transfer') : await reject.run(payment.id, note);
        if (result.ok) toast({ tone: 'success', title: found ? 'Đã ghi nhận tiền' : 'Đã báo cho bệnh nhân' });
        else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
        onClose();
      }}>
      {found ? null : (
        <TextField
          label="Nội dung báo cho bệnh nhân"
          required
          placeholder="Ví dụ: Vui lòng gửi ảnh biên lai hoặc gọi phòng khám."
          value={note}
          onChangeText={setNote}
          maxLength={500}
          multiline
        />
      )}
    </ConfirmDialog>
  );
}

/** Records a refund that was already transferred or handed back. */
export function RefundDialog({ payment: p, view, onClose }: { payment: Payment; view: AppointmentView; onClose: () => void }) {
  const toast = useToast();
  const refund = useBillingAction('adminRefund');
  const due = p.refund_due ?? 0;
  const [text, setText] = useState(groupAmount(String(due || p.amount - p.refunded_amount)));
  const [note, setNote] = useState('');
  const amount = parseAmount(text);
  const max = p.amount - p.refunded_amount;
  const invalid = amount === null || amount > max || (amount === 0 && due === 0);
  const needsNote = amount !== due;
  return (
    <ConfirmDialog
      open
      title="Hoàn tiền"
      message={`${view.patient.full_name} · Lịch hẹn #${view.appointment.id} · ${PAYMENT_TYPE_LABEL[p.payment_type]} ${fmtVND(p.amount)}`}
      confirmLabel="Đã hoàn tiền"
      confirmDisabled={invalid || (needsNote && !note.trim())}
      loading={refund.busy}
      onClose={onClose}
      onConfirm={async () => {
        if (amount === null) return;
        const result = await refund.run(p.id, amount, note);
        if (result.ok) toast({ tone: 'success', title: amount > 0 ? `Đã ghi nhận hoàn ${fmtVND(amount)}` : 'Đã đóng yêu cầu hoàn tiền' });
        else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
        onClose();
      }}>
      <InfoBox>
        <ThemedText type="small">
          {due > 0 ? `Cần hoàn ${fmtVND(due)}` : 'Khoản này chưa có yêu cầu hoàn'}
          {p.refund_reason ? ` · ${REFUND_REASON_LABEL[p.refund_reason]}` : ''}
        </ThemedText>
        <ThemedText type="small" selectable>
          Tài khoản nhận: {p.refund_account || 'bệnh nhân chưa gửi'}
        </ThemedText>
      </InfoBox>
      <TextField
        label="Số tiền hoàn (₫)"
        required
        value={text}
        onChangeText={(value) => setText(groupAmount(value))}
        keyboardType="number-pad"
        maxLength={13}
        error={amount !== null && amount > max ? `Tối đa ${fmtVND(max)}.` : undefined}
        hint="Chuyển tiền cho bệnh nhân trước, rồi ghi nhận tại đây."
      />
      <TextField
        label={needsNote ? 'Lý do (bắt buộc khi khác số cần hoàn)' : 'Ghi chú (không bắt buộc)'}
        required={needsNote}
        value={note}
        onChangeText={setNote}
        maxLength={500}
      />
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
