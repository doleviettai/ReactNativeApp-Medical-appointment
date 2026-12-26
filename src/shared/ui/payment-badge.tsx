import { isHeld } from '@/core/domain/payment-rules';
import type { Appointment, AppointmentPaymentStatus } from '@/core/domain/types';
import type { StatusTone } from '@/shared/theme/theme';
import { Chip } from '@/shared/ui/chip';

const META: Record<AppointmentPaymentStatus, { label: string; tone: StatusTone }> = {
  unpaid: { label: 'Chưa trả phí khám', tone: 'warning' },
  deposit_paid: { label: 'Đã đặt cọc', tone: 'info' },
  paid: { label: 'Đã trả phí khám', tone: 'success' },
  refunded: { label: 'Đã hoàn tiền', tone: 'neutral' },
};

/** State of the consultation fee; nothing for free visits and for closed visits that were never paid. */
export function PaymentBadge({ appointment: a }: { appointment: Appointment }) {
  const status = a.payment_status ?? 'unpaid';
  if (a.fee_vnd === 0) return null;
  if (isHeld(a)) return <Chip label="Giữ chỗ · Chờ thanh toán" tone="warning" />;
  if (status === 'unpaid' && (a.status === 'cancelled' || a.status === 'no_show')) return null;
  return <Chip label={META[status].label} tone={META[status].tone} />;
}
