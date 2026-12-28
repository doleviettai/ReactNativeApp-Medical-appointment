import { isDemoPayment, type BankSyncResult } from '@/core/data/payment-repository';
import { useBillingAction, usePaymentSettings } from '@/features/billing/hooks/use-billing';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Button } from '@/shared/ui/button';
import { useToast, type ToastInput } from '@/shared/ui/toast';

function resultMessage({ checked, added, matched, failed, more }: BankSyncResult): ToastInput {
  const review = added - matched;
  const found = [matched ? `${matched} khoản tự khớp` : '', review ? `${review} khoản cần xử lý` : ''].filter(Boolean).join(', ');
  // Something is still unknown to the app, so the bank statement has the last word.
  if (failed || more) {
    return {
      tone: 'error',
      title: failed ? `Có ${failed} giao dịch không đọc được` : 'Chưa xem hết giao dịch',
      description: `${added ? `Đã thêm ${added} giao dịch: ${found}. ` : ''}Hãy đối chiếu sao kê ngân hàng cho phần còn lại.`,
    };
  }
  if (added) return { tone: 'success', title: `Đã thêm ${added} giao dịch`, description: `${found}.` };
  return { tone: 'success', title: 'Không có giao dịch nào bị lỡ', description: `Đã đối chiếu ${checked} giao dịch gần đây.` };
}

/** Asks SePay for transfers it could not report. Only shown once SePay has been connected. */
export function BankSyncButton() {
  const toast = useToast();
  const { data: settings } = usePaymentSettings();
  const sync = useBillingAction('adminSyncBank');
  if (isDemoPayment() || !settings?.gateway_last_at) return null;

  async function run() {
    const result = await sync.run();
    toast(result.ok ? resultMessage(result.value) : { tone: 'error', ...ERROR_MESSAGE[result.code] });
  }
  return <Button title="Tìm giao dịch bị lỡ" icon="refresh" variant="secondary" loading={sync.busy} onPress={run} fullWidth />;
}
