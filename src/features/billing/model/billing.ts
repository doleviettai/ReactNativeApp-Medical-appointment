/** Pure selectors for the patient's payments, the cashier screen and the booking choice. */
import { slotInstant } from '@/core/domain/appointment-rules';
import { feeLeft, feePaid, isFeePayment, isReported, sum } from '@/core/domain/payment-rules';
import type { AppointmentView, BankTransaction, PayChoice, Payment, PaymentMethod, ServiceOrder } from '@/core/domain/types';
import { clinicDate } from '@/core/utils/format';

// ---------- booking ----------

/** Ways to pay offered when booking, the default first. Empty: a deposit is needed but cannot be paid online. */
export function payChoices(input: { fee: number; online: boolean; depositRequired: boolean; depositAmount: number }): PayChoice[] {
  const { fee, online, depositRequired, depositAmount } = input;
  if (!depositRequired) return fee > 0 && online ? ['later', 'full'] : ['later'];
  if (fee === 0) return ['full'];
  if (!online) return [];
  return depositAmount < fee ? ['deposit', 'full'] : ['full'];
}

// ---------- one visit ----------

const isOpenServiceCharge = (p: Payment) => p.payment_type === 'service' && p.status === 'pending';

export interface VisitMoney {
  paid: number;
  left: number;
  /** A transfer of the fee was reported and is being checked. */
  feeReported: Payment | null;
  serviceCharge: Payment | null;
  refunds: Payment[];
  orders: ServiceOrder[];
}

export function visitMoney(view: AppointmentView, payments: readonly Payment[], orders: readonly ServiceOrder[]): VisitMoney {
  const id = view.appointment.id;
  const own = payments.filter((p) => p.appointment_id === id);
  return {
    paid: feePaid(id, own),
    left: feeLeft(view, own),
    feeReported: own.find((p) => isFeePayment(p) && isReported(p)) ?? null,
    serviceCharge: own.find(isOpenServiceCharge) ?? null,
    refunds: own.filter(owesRefund),
    orders: orders.filter((o) => o.appointment_id === id),
  };
}

export const owesRefund = (p: Payment) => p.status === 'paid' && (p.refund_due ?? 0) > 0;

// ---------- patient's payment list ----------

export type PaymentGroup = 'todo' | 'checking' | 'refund' | 'done' | 'closed';

export function paymentGroup(p: Payment): PaymentGroup {
  if (isReported(p)) return 'checking';
  if (p.status === 'pending') return 'todo';
  if (owesRefund(p)) return 'refund';
  return p.status === 'failed' ? 'closed' : 'done';
}

const GROUP_ORDER: PaymentGroup[] = ['todo', 'checking', 'refund', 'done', 'closed'];

/** What needs the patient first, then the newest. */
export const sortPayments = (payments: readonly Payment[]) =>
  [...payments].sort(
    (a, b) =>
      GROUP_ORDER.indexOf(paymentGroup(a)) - GROUP_ORDER.indexOf(paymentGroup(b)) || b.created_at.localeCompare(a.created_at),
  );

// ---------- cashier ----------

export interface CashierSource {
  appointments: readonly AppointmentView[];
  payments: readonly Payment[];
  bankTransactions: readonly BankTransaction[];
}

export interface DueItem {
  view: AppointmentView;
  fee: number;
  serviceCharge: Payment | null;
}

/** Today's patients who arrived and still owe the fee, plus every unpaid service charge. */
export function dueItems({ appointments, payments }: CashierSource, now: Date = new Date()): DueItem[] {
  const today = clinicDate(now);
  const byVisit = new Map<string, Payment[]>();
  for (const p of payments) byVisit.set(p.appointment_id, [...(byVisit.get(p.appointment_id) ?? []), p]);
  return appointments
    .map((view): DueItem => {
      const { appointment: a, slot } = view;
      const own = byVisit.get(a.id) ?? [];
      const here = slot.slot_date === today && !!a.checked_in_at && ['pending', 'confirmed', 'completed'].includes(a.status);
      const checking = own.some((p) => isFeePayment(p) && isReported(p));
      return {
        view,
        fee: here && !checking ? feeLeft(view, own) : 0,
        serviceCharge: own.find((p) => isOpenServiceCharge(p) && !p.reported_at) ?? null,
      };
    })
    .filter((item) => item.fee > 0 || item.serviceCharge)
    .sort((a, b) => slotInstant(a.view.slot) - slotInstant(b.view.slot));
}

export interface PaymentItem {
  payment: Payment;
  view: AppointmentView;
}

function withViews({ appointments }: CashierSource, payments: readonly Payment[]): PaymentItem[] {
  const views = new Map(appointments.map((v) => [v.appointment.id, v]));
  return payments.flatMap((payment) => {
    const view = views.get(payment.appointment_id);
    return view ? [{ payment, view }] : [];
  });
}

const needsReview = (t: BankTransaction) => t.status === 'review';

/** Transfers to look for in the bank statement, the longest waiting first. Money that already arrived is in `bankReviews`. */
export function transfersToCheck(source: CashierSource): PaymentItem[] {
  const arrived = new Set(source.bankTransactions.filter(needsReview).map((t) => t.payment_id));
  return withViews(source, source.payments.filter((p) => isReported(p) && !arrived.has(p.id))).sort((a, b) =>
    a.payment.reported_at!.localeCompare(b.payment.reported_at!),
  );
}

export interface BankReview {
  transaction: BankTransaction;
  /** The charge its content points at, if any. */
  item: PaymentItem | null;
}

/** Money that arrived but the app could not match, the oldest first. */
export const bankReviews = (source: CashierSource): BankReview[] =>
  source.bankTransactions
    .filter(needsReview)
    .sort((a, b) => a.transacted_at.localeCompare(b.transacted_at))
    .map((transaction) => ({
      transaction,
      item: withViews(source, source.payments.filter((p) => p.id === transaction.payment_id))[0] ?? null,
    }));

/** Unpaid charges the money could belong to, the most likely first: named in the content, same amount, still open, newest. */
export function chargesFor(source: CashierSource, t: BankTransaction): PaymentItem[] {
  const rank = (p: Payment) => (p.id === t.payment_id ? 0 : 4) + (p.amount === t.amount ? 0 : 2) + (p.status === 'pending' ? 0 : 1);
  return withViews(source, source.payments.filter((p) => p.status === 'pending' || p.status === 'failed')).sort(
    (a, b) => rank(a.payment) - rank(b.payment) || b.payment.created_at.localeCompare(a.payment.created_at),
  );
}

export interface AcceptOutcome {
  /** A service must be paid in full, so this money cannot be counted for it. */
  blocked: boolean;
  closed: boolean;
  refund: number;
  /** Still to pay afterwards. */
  missing: number;
}

/** What counting `received` for this charge leads to (same rules as `adminResolveBankTransaction`). */
export function acceptOutcome({ payment: p, view }: PaymentItem, received: number, payments: readonly Payment[]): AcceptOutcome {
  const service = p.payment_type === 'service';
  const closed = view.appointment.status === 'cancelled' || view.appointment.status === 'no_show';
  const owed = service ? p.amount : feeLeft(view, payments);
  const missing = Math.max(0, owed - received);
  const blocked = service && missing > 0;
  if (closed && !blocked) return { blocked, closed, refund: received, missing: 0 };
  return { blocked, closed, refund: Math.max(0, received - owed), missing };
}

/** Number on the cashier badge: money to look at, plus refunds. */
export const cashierTodo = (source: CashierSource) => bankReviews(source).length + transfersToCheck(source).length + refundsToPay(source).length;

export const refundsToPay = (source: CashierSource) =>
  withViews(source, source.payments.filter(owesRefund)).sort((a, b) => a.payment.id.localeCompare(b.payment.id, 'en', { numeric: true }));

const onDay = (iso: string | null, day: string) => !!iso && clinicDate(new Date(iso)) === day;

/** Money in and out on one clinic day, newest first, with totals per method. */
export function cashbook(source: CashierSource, day: string) {
  const items = withViews(
    source,
    source.payments.filter((p) => (p.status === 'paid' || p.status === 'refunded') && (onDay(p.paid_at, day) || onDay(p.refunded_at, day))),
  );
  const entries = items
    .flatMap(({ payment, view }) => [
      ...(onDay(payment.paid_at, day) ? [{ key: `in-${payment.id}`, payment, view, amount: payment.amount, at: payment.paid_at! }] : []),
      ...(onDay(payment.refunded_at, day) && payment.refunded_amount > 0
        ? [{ key: `out-${payment.id}`, payment, view, amount: -payment.refunded_amount, at: payment.refunded_at! }]
        : []),
    ])
    .sort((a, b) => b.at.localeCompare(a.at));
  const received = entries.filter((e) => e.amount > 0);
  const byMethod = (method: PaymentMethod) => sum(received.filter((e) => e.payment.method === method).map((e) => e.amount));
  return {
    entries,
    received: sum(received.map((e) => e.amount)),
    refunded: -sum(entries.filter((e) => e.amount < 0).map((e) => e.amount)),
    cash: byMethod('cash'),
    transfer: byMethod('bank_transfer'),
    other: byMethod('card') + byMethod('ewallet'),
  };
}

// ---------- typing amounts ----------

/** "1.200.000 đ" → 1200000; empty text → null. */
export function parseAmount(text: string): number | null {
  const digits = text.replace(/\D/g, '');
  return digits ? Number(digits) : null;
}

/** Groups digits while typing: "1200000" → "1.200.000". */
export const groupAmount = (text: string) => text.replace(/\D/g, '').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
