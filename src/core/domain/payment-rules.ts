/**
 * Money rules. The server applies the same ones in supabase/setup/02_app_features.sql (section 8e);
 * the demo data uses these through `data/payment-store`. Keep both in step.
 *
 * Two collections: the consultation fee (when booking, or at the desk) and, later, the services the
 * doctor ordered and the patient accepted.
 */
import { clinicDate } from '../utils/format';
import { mustReselect, slotInstant } from './appointment-rules';
import type { Appointment, AppointmentView, BankAccount, Payment, PayChoice, ServiceOrder, TimeSlot } from './types';

/** A prepaid booking keeps its slot this long without money. */
export const HOLD_MINUTES = 15;
/** The slot is given back this much later, because money sent in the last minute needs time to arrive. */
export const HOLD_GRACE_MINUTES = 2;
/** Cancelling at least this long before the visit gives everything back. */
export const FREE_CANCEL_HOURS = 24;

/** Booked with "pay now" and no money received yet. */
export const isHeld = (a: Appointment) => a.status === 'pending' && !!a.hold_expires_at;

/** Waiting for staff to confirm; a held slot is waiting for money instead. */
export const needsConfirmation = (v: Pick<AppointmentView, 'appointment'>) => v.appointment.status === 'pending' && !isHeld(v.appointment);

/** Fee locked at booking (older rows: the doctor's current fee). */
export const feeOf = (v: Pick<AppointmentView, 'appointment' | 'doctor'>) => v.appointment.fee_vnd ?? v.doctor.doctor.consultation_fee;

export const isFeePayment = (p: Payment) => p.payment_type !== 'service';

/** What the clinic keeps from one payment. */
export const netAmount = (p: Payment) => (p.status === 'paid' || p.status === 'refunded' ? p.amount - p.refunded_amount : 0);

export const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export const feePaid = (appointmentId: string, payments: readonly Payment[]) =>
  sum(payments.filter((p) => p.appointment_id === appointmentId && isFeePayment(p)).map(netAmount));

export const feeLeft = (v: Pick<AppointmentView, 'appointment' | 'doctor'>, payments: readonly Payment[]) =>
  Math.max(0, feeOf(v) - feePaid(v.appointment.id, payments));

/** The patient says the money was sent; staff still have to find it in the bank statement. */
export const isReported = (p: Payment) => p.status === 'pending' && !!p.reported_at;

/** The fee charge waiting for money, if any (the server allows one per appointment). */
export const openFeeCharge = (appointmentId: string, payments: readonly Payment[]) =>
  payments.find((p) => p.appointment_id === appointmentId && isFeePayment(p) && p.status === 'pending');

/** Amount asked for right after booking. */
export const prepayAmount = (choice: PayChoice, fee: number, depositAmount: number) =>
  choice === 'later' ? 0 : choice === 'deposit' ? Math.min(depositAmount, fee) : fee;

/**
 * Whether the fee is given back when the appointment is cancelled: always when the clinic cancels or
 * the doctor is away; for the patient only from 24 h before, and not after a late change of time.
 */
export function refundsOnCancel(a: Appointment, slot: TimeSlot, byPatient: boolean, now: Date = new Date()): boolean {
  if (!byPatient || mustReselect(a, slot)) return true;
  return (a.late_reschedule_count ?? 0) === 0 && slotInstant(slot) - now.getTime() >= FREE_CANCEL_HOURS * 3_600_000;
}

export type OrderStage = 'waiting_answer' | 'waiting_payment' | 'ready' | 'done' | 'declined' | 'cancelled';

export function orderStage(o: ServiceOrder): OrderStage {
  if (o.status === 'proposed') return 'waiting_answer';
  if (o.status === 'accepted') return o.paid_at ? 'ready' : 'waiting_payment';
  return o.status;
}

/**
 * Text the patient types in the transfer, used to match the bank statement: `CC000125`. At least six
 * digits, as in SePay's payment code settings; the server reads it in `app_bank_transaction`.
 */
export const transferContent = (paymentId: string) => `CC${paymentId.replace(/\D/g, '').padStart(6, '0')}`;

export const onlinePaymentOn = (s: Pick<BankAccount, 'account_number'>) => !!s.account_number;

const within = (iso: string | null, from: string, to: string) => {
  if (!iso) return false;
  const day = clinicDate(new Date(iso));
  return day >= from && day <= to;
};

/** Money received minus money returned in [from, to] (clinic days, inclusive). */
export const collectedBetween = (payments: readonly Payment[], from: string, to: string) =>
  sum(
    payments
      .filter((p) => p.status === 'paid' || p.status === 'refunded')
      .map((p) => (within(p.paid_at, from, to) ? p.amount : 0) - (within(p.refunded_at, from, to) ? p.refunded_amount : 0)),
  );
