/**
 * Money engine of the demo data: the same effects as the SQL functions `app_settle_payment`,
 * `app_close_money`, `app_charge_services` and `app_release_expired_holds`. With Supabase nothing here
 * runs. Callers emit the change.
 */
import { feeOf, feePaid, HOLD_GRACE_MINUTES, isFeePayment, isHeld, isReported, refundsOnCancel, sum } from '../domain/payment-rules';
import type { Appointment, NotificationCategory, Payment, PaymentMethod, RefundReason, Role } from '../domain/types';
import { AppError } from '../errors';
import { fmtVND } from '../utils/format';
import { appointmentView, db, enqueueNotification, logEvent, nowIso, releaseSlot } from './store';

const nextId = (rows: readonly { id: string }[]) => Math.max(0, ...rows.map((r) => Number(r.id.replace(/\D/g, '')) || 0)) + 1;

export const nextOrderId = () => String(nextId(db.serviceOrders));

/** Like the server's identity column, so the transfer content (`CC` + number) stays unique. */
export function addPayment(a: Appointment, amount: number, type: Payment['payment_type'], method: PaymentMethod = 'bank_transfer'): Payment {
  const id = `pay-${nextId(db.payments.filter((p) => p.id.startsWith('pay-') && /^pay-\d+$/.test(p.id)))}`;
  const payment: Payment = {
    id,
    appointment_id: a.id,
    patient_id: a.patient_id,
    amount,
    refunded_amount: 0,
    payment_type: type,
    status: 'pending',
    method,
    idempotency_key: `charge-${id}`,
    paid_at: null,
    refunded_at: null,
    reported_at: null,
    refund_due: 0,
    refund_reason: '',
    refund_account: '',
    created_at: nowIso(),
  };
  db.payments.push(payment);
  return payment;
}

export function notify(userId: string | undefined, category: NotificationCategory, title: string, body: string, deepLink: string, dedupe: string) {
  // The demo store keeps one list for everybody, so the receiver is part of the key.
  if (userId) enqueueNotification({ userId, category, title, body, deepLink, dedupeKey: `${dedupe}-${userId}` });
}

export function notifyAdmins(category: NotificationCategory, title: string, body: string, deepLink: string, dedupe: string) {
  for (const admin of db.profiles.filter((p) => p.role === 'admin')) notify(admin.id, category, title, body, deepLink, dedupe);
}

const nameOf = (userId: string) => db.profiles.find((p) => p.id === userId)?.full_name ?? '';
export const doctorUser = (doctorId: string) => db.doctors.find((d) => d.id === doctorId)?.profile_id;

function owe(p: Payment, amount: number, reason: RefundReason) {
  p.refund_due = Math.min(amount, p.amount - p.refunded_amount);
  p.refund_reason = reason;
}

/** Records that the money arrived: the only place that turns a charge into "paid" and confirms the booking. */
export function settlePayment(p: Payment, method: PaymentMethod) {
  if (p.status === 'paid') return;
  if (p.status !== 'pending' && p.status !== 'failed') throw new AppError('ACTION_NOT_ALLOWED');
  const a = db.appointments.find((x) => x.id === p.appointment_id);
  const view = a && appointmentView(a);
  if (!a || !view) throw new AppError('NOT_FOUND');
  Object.assign(p, { status: 'paid', method, paid_at: nowIso() });

  if (a.status === 'cancelled' || a.status === 'no_show') {
    owe(p, p.amount, 'late_payment');
    notify(a.patient_id, 'payment', 'Đã nhận tiền, sẽ hoàn lại cho bạn', `Phòng khám nhận được ${fmtVND(p.amount)} sau khi lịch hẹn #${a.id} đã kết thúc. Vui lòng nhập tài khoản nhận hoàn tiền.`, '/client/payments', `paid-${p.id}`);
    return;
  }
  if (p.payment_type === 'service') {
    const orders = db.serviceOrders.filter((o) => o.payment_id === p.id);
    for (const o of orders) if ((o.status === 'accepted' || o.status === 'done') && !o.paid_at) o.paid_at = p.paid_at;
    const dropped = sum(orders.filter((o) => o.status === 'declined' || o.status === 'cancelled').map((o) => o.price));
    if (dropped > 0) owe(p, dropped, 'service_not_done');
    notify(a.patient_id, 'payment', 'Đã nhận tiền dịch vụ', `Phòng khám đã nhận ${fmtVND(p.amount)}. Bạn có thể làm dịch vụ theo hướng dẫn của bác sĩ.`, `/client/services?id=${a.id}`, `paid-${p.id}`);
    notify(doctorUser(a.doctor_id), 'payment', 'Bệnh nhân đã trả tiền dịch vụ', `${view.patient.full_name} đã trả ${fmtVND(p.amount)}. Có thể thực hiện dịch vụ.`, `/doctor/appointment/${a.id}`, `paid-${p.id}`);
    return;
  }
  const over = feePaid(a.id, db.payments) - feeOf(view);
  if (over > 0) owe(p, over, 'overpaid');
  const wasPending = a.status === 'pending';
  a.payment_status = over >= 0 ? 'paid' : 'deposit_paid';
  a.fee_paid_at = a.fee_paid_at ?? p.reported_at ?? p.paid_at;
  a.hold_expires_at = null;
  a.updated_at = nowIso();
  if (wasPending) {
    a.status = 'confirmed';
    logEvent(a, 'confirm', 'admin');
    notify(a.patient_id, 'payment', 'Đã nhận tiền, lịch hẹn đã xác nhận', `Phòng khám đã nhận ${fmtVND(p.amount)}. Vui lòng đến trước 15 phút.`, '/client/appointments', `paid-${p.id}`);
    notify(doctorUser(a.doctor_id), 'appointment_booked', 'Bạn có lịch hẹn mới', `${view.patient.full_name} (đã trả tiền).`, `/doctor/appointment/${a.id}`, `paid-${p.id}`);
  } else {
    notify(a.patient_id, 'payment', 'Đã nhận tiền khám', `Phòng khám đã nhận ${fmtVND(p.amount)} cho lịch hẹn #${a.id}.`, '/client/payments', `paid-${p.id}`);
  }
}

/** Call before completing: accepted services must be marked done or not done first. */
export function requireServicesClosed(a: Appointment) {
  if (db.serviceOrders.some((o) => o.appointment_id === a.id && o.status === 'accepted')) throw new AppError('SERVICES_OPEN');
}

/** Applies the refund policy after `a.status` became cancelled, no_show or completed. */
export function closeMoney(a: Appointment, actor: Role) {
  const orders = db.serviceOrders.filter((o) => o.appointment_id === a.id);
  if (a.status === 'completed') {
    for (const o of orders) if (o.status === 'proposed') o.status = 'cancelled';
    return;
  }
  const payments = db.payments.filter((p) => p.appointment_id === a.id);
  const slot = db.slots.find((s) => s.id === a.slot_id);
  // The rule looks at the appointment as it was: still active.
  if (a.status === 'cancelled' && slot && refundsOnCancel({ ...a, status: 'confirmed' }, slot, actor === 'patient')) {
    for (const p of payments) {
      if (p.status === 'paid' && isFeePayment(p) && p.refunded_amount < p.amount) {
        owe(p, p.amount - p.refunded_amount, actor === 'patient' ? 'patient_cancelled' : 'clinic_cancelled');
      }
    }
  }
  for (const o of orders) {
    const paid = o.status === 'accepted' && o.paid_at ? payments.find((p) => p.id === o.payment_id && p.status === 'paid') : undefined;
    if (paid) owe(paid, (paid.refund_due ?? 0) + o.price, 'service_not_done');
    if (o.status === 'accepted' || o.status === 'proposed') o.status = 'cancelled';
  }
  for (const p of payments) if (p.status === 'pending' && !p.reported_at) p.status = 'failed';
  const due = sum(payments.map((p) => p.refund_due ?? 0));
  if (due > 0) {
    notify(a.patient_id, 'payment', `Bạn được hoàn ${fmtVND(due)}`, 'Vui lòng nhập tài khoản nhận hoàn tiền trong mục Thanh toán.', '/client/payments', `refund-due-${a.id}`);
    notifyAdmins('payment', 'Cần hoàn tiền', `${nameOf(a.patient_id)}: hoàn ${fmtVND(due)} của lịch hẹn #${a.id}.`, '/admin/cashier', `refund-due-${a.id}`);
  }
}

/** Puts the accepted, unpaid services of a visit into one charge. A charge already reported keeps its amount. */
export function chargeServices(a: Appointment) {
  const orders = db.serviceOrders.filter((o) => o.appointment_id === a.id);
  const ts = nowIso();
  for (const o of orders) if (o.status === 'accepted' && o.price === 0 && !o.paid_at) o.paid_at = ts;
  let charge = db.payments.find((p) => p.appointment_id === a.id && p.payment_type === 'service' && p.status === 'pending' && !p.reported_at);
  const free = orders.filter((o) => !o.paid_at && (!o.payment_id || o.payment_id === charge?.id));
  const owed = free.filter((o) => o.status === 'accepted' || o.status === 'done');
  const total = sum(owed.map((o) => o.price));
  if (!total) {
    for (const o of free) o.payment_id = null;
    if (charge) db.payments.splice(db.payments.indexOf(charge), 1);
    return;
  }
  charge ??= addPayment(a, total, 'service');
  charge.amount = total;
  for (const o of free) o.payment_id = owed.includes(o) ? charge.id : null;
}

/** Gives back slots whose 15 minutes (and the short grace after them) passed without money. */
export function releaseExpiredHolds(now: Date = new Date()) {
  for (const a of db.appointments) {
    if (!isHeld(a) || Date.parse(a.hold_expires_at!) + HOLD_GRACE_MINUTES * 60_000 > now.getTime()) continue;
    if (db.payments.some((p) => p.appointment_id === a.id && isReported(p))) continue;
    a.status = 'cancelled';
    a.cancel_reason = 'Hết thời gian giữ chỗ chờ thanh toán';
    a.updated_at = nowIso();
    releaseSlot(a);
    logEvent(a, 'cancel', 'admin', { reason: a.cancel_reason });
    closeMoney(a, 'admin');
    for (const f of db.followUps) if (f.booked_appointment_id === a.id) Object.assign(f, { status: 'pending', booked_appointment_id: null });
    notify(a.patient_id, 'payment', 'Đã hết giờ giữ chỗ', `Lịch hẹn #${a.id} đã được trả lại vì chưa có thanh toán. Nếu bạn đã chuyển khoản, hãy mở mục Thanh toán và bấm "Tôi đã chuyển khoản".`, '/client/payments', `hold-${a.id}`);
  }
}
