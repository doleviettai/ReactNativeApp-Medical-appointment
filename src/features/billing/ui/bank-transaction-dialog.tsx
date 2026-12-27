import { useState } from 'react';

import { transferContent } from '@/core/domain/payment-rules';
import type { BankTransaction } from '@/core/domain/types';
import { fmtDate, fmtVND } from '@/core/utils/format';
import { useBillingAction } from '@/features/billing/hooks/use-billing';
import { acceptOutcome, chargesFor, type AcceptOutcome, type CashierSource } from '@/features/billing/model/billing';
import { ERROR_MESSAGE, PAYMENT_TYPE_LABEL } from '@/shared/i18n/vi';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Notice } from '@/shared/ui/feedback';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { useToast } from '@/shared/ui/toast';

function outcomeText({ blocked, closed, refund, missing }: AcceptOutcome): string {
  if (blocked) {
    return `Dịch vụ phải trả đủ mới được làm, còn thiếu ${fmtVND(missing)}. Thu nốt tại quầy, bấm “Đã xử lý” cho giao dịch này, rồi ghi nhận khoản dịch vụ.`;
  }
  if (closed) return `Lịch hẹn đã đóng. ${fmtVND(refund)} sẽ chuyển sang mục “Cần hoàn”.`;
  if (refund > 0) return `Thừa ${fmtVND(refund)}. Phần thừa sẽ chuyển sang mục “Cần hoàn”.`;
  if (missing > 0) return `Phí khám còn thiếu ${fmtVND(missing)}, thu tại quầy khi bệnh nhân đến.`;
  return 'Khoản thu này sẽ được ghi là đã trả đủ.';
}

/** Counts money that arrived for one unpaid charge, with the amount that really arrived. */
export function AcceptBankDialog({ transaction: t, source, onClose }: { transaction: BankTransaction; source: CashierSource; onClose: () => void }) {
  const toast = useToast();
  const resolve = useBillingAction('adminResolveBankTransaction');
  const charges = chargesFor(source, t);
  const [picked, setPicked] = useState(() => (charges[0]?.payment.id === t.payment_id ? t.payment_id : null) ?? '');
  const item = charges.find((c) => c.payment.id === picked);
  const outcome = item && acceptOutcome(item, t.amount, source.payments);
  return (
    <ConfirmDialog
      open
      title={`Ghi nhận ${fmtVND(t.amount)}`}
      message={`Nội dung chuyển khoản: ${t.content || 'không có'}`}
      confirmLabel="Ghi nhận"
      tone="success"
      confirmDisabled={!outcome || outcome.blocked}
      loading={resolve.busy}
      onClose={onClose}
      onConfirm={async () => {
        const result = await resolve.run(t.id, { paymentId: picked });
        if (result.ok) toast({ tone: 'success', title: `Đã ghi nhận ${fmtVND(t.amount)}` });
        else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
        onClose();
      }}>
      {charges.length ? (
        <SelectField
          label="Khoản thu"
          required
          searchable
          placeholder="Chọn bệnh nhân và khoản thu"
          value={picked}
          onChange={setPicked}
          options={charges.map(({ payment: p, view }) => ({
            value: p.id,
            label: `${view.patient.full_name} · ${fmtVND(p.amount)}`,
            description: `${PAYMENT_TYPE_LABEL[p.payment_type]} · Lịch #${view.appointment.id} ngày ${fmtDate(view.slot.slot_date)} · ${transferContent(p.id)}${p.status === 'failed' ? ' · Đã đóng' : ''}`,
          }))}
        />
      ) : (
        <Notice tone="info" title="Không có khoản thu nào đang chờ">
          Thu tiền ở chi tiết lịch hẹn với hình thức “Chuyển khoản”, rồi bấm “Đã xử lý” cho giao dịch này.
        </Notice>
      )}
      {outcome ? <Notice tone={outcome.blocked ? 'danger' : outcome.refund || outcome.missing ? 'warning' : 'success'}>{outcomeText(outcome)}</Notice> : null}
    </ConfirmDialog>
  );
}

/** Closes a transaction that was dealt with outside the app. */
export function DismissBankDialog({ transaction: t, onClose }: { transaction: BankTransaction; onClose: () => void }) {
  const toast = useToast();
  const resolve = useBillingAction('adminResolveBankTransaction');
  const [note, setNote] = useState('');
  return (
    <ConfirmDialog
      open
      title={`Đã xử lý ${fmtVND(t.amount)}?`}
      message="Dùng khi khoản tiền không phải của bệnh nhân, đã được chuyển trả, hoặc đã ghi nhận bằng cách khác. App sẽ không ghi nhận khoản này."
      confirmLabel="Đã xử lý"
      confirmDisabled={!note.trim()}
      loading={resolve.busy}
      onClose={onClose}
      onConfirm={async () => {
        const result = await resolve.run(t.id, { note });
        if (result.ok) toast({ tone: 'success', title: 'Đã đánh dấu xử lý xong' });
        else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
        onClose();
      }}>
      <TextField
        label="Đã xử lý thế nào"
        required
        placeholder="Ví dụ: Đã chuyển trả cho người gửi."
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
      />
    </ConfirmDialog>
  );
}
