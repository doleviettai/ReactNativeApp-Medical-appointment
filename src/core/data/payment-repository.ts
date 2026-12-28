/**
 * Payments, the service price list and services ordered during a visit. Reads load the tables from
 * Supabase first; writes call the server functions of section 8e. Without Supabase settings the same
 * rules run on the demo data (`payment-store`).
 *
 * SePay reports money that arrives to the server (supabase/functions/sepay-webhook), which confirms the
 * charge by itself. An administrator handles what did not match, asks SePay for transfers that were never
 * reported (supabase/functions/sepay-sync), or confirms by hand when SePay is not connected. The demo data
 * has a "money received" button instead.
 */
import { feeLeft, isReported, onlinePaymentOn, openFeeCharge } from '../domain/payment-rules';
import type { AppointmentView, BankAccount, MedicalService, Payment, PaymentMethod, PaymentSettings, ServiceOrder } from '../domain/types';
import { AppError } from '../errors';
import {
  addPayment,
  chargeServices,
  closeMoney,
  doctorUser,
  nextOrderId,
  notify,
  notifyAdmins,
  releaseExpiredHolds,
  settlePayment,
} from './payment-store';
import { invoke, isRemote, refreshRemote, releaseHolds, remoteClient, rpcWrite, sync } from './remote';
import { appointmentView, db, delay, emitChange, logEvent, nowIso, releaseSlot, requireAdmin, requireProfile, uid, views, writeAuditLog } from './store';
import { fmtVND } from '../utils/format';

/** The demo cannot receive real money, so its QR code is not a bank code. */
export const isDemoPayment = () => !isRemote();

const MAX_AMOUNT = 1_000_000_000;
const isAmount = (n: number, min = 0) => Number.isSafeInteger(n) && n >= min && n <= MAX_AMOUNT;

// ---------- reading ----------

export async function getPaymentSettings(): Promise<PaymentSettings> {
  await sync(['paymentSettings'], 100);
  return { ...db.paymentSettings };
}

export interface PatientBilling {
  appointments: AppointmentView[];
  /** Newest first. */
  payments: Payment[];
  orders: ServiceOrder[];
  settings: PaymentSettings;
}

export async function getPatientBilling(userId: string): Promise<PatientBilling> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'payments', 'serviceOrders', 'paymentSettings'], 200);
  return {
    appointments: views(db.appointments.filter((a) => a.patient_id === userId)),
    payments: db.payments.filter((p) => p.patient_id === userId).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((p) => ({ ...p })),
    orders: db.serviceOrders.filter((o) => o.patient_id === userId).map((o) => ({ ...o })),
    settings: { ...db.paymentSettings },
  };
}

/** Price list; `all` includes the services that are switched off (administrators only see those). */
export async function listMedicalServices(all = false): Promise<MedicalService[]> {
  await sync(['medicalServices'], 150);
  return db.medicalServices
    .filter((s) => all || s.is_active)
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    .map((s) => ({ ...s }));
}

// ---------- patient ----------

const ownAppointment = (userId: string, id: string) => {
  const a = db.appointments.find((x) => x.id === id && x.patient_id === userId);
  if (!a) throw new AppError('NOT_FOUND');
  return a;
};

/** Opens (or recalculates) the charge for the unpaid part of the fee. Returns the payment id. */
export async function payFee(userId: string, appointmentId: string): Promise<string> {
  if (isRemote()) return String(await rpcWrite<number>('app_pay_fee', { p_appointment_id: Number(appointmentId) }));
  await delay(300);
  const a = ownAppointment(userId, appointmentId);
  if (a.status === 'cancelled' || a.status === 'no_show') throw new AppError('ACTION_NOT_ALLOWED');
  const open = openFeeCharge(a.id, db.payments);
  if (open && (open.reported_at || a.hold_expires_at)) return open.id;
  if (!onlinePaymentOn(db.paymentSettings)) throw new AppError('ONLINE_PAYMENT_OFF');
  const due = feeLeft(appointmentView(a)!, db.payments);
  if (due <= 0) throw new AppError('STATE_CHANGED');
  const charge = open ?? addPayment(a, due, 'consultation');
  Object.assign(charge, { amount: due, payment_type: 'consultation' });
  emitChange();
  return charge.id;
}

const ownPayment = (userId: string, id: string) => {
  const p = db.payments.find((x) => x.id === id && x.patient_id === userId);
  if (!p) throw new AppError('NOT_FOUND');
  return p;
};

/** "I have made the transfer": asks staff to check, never proof of payment. */
export async function reportTransfer(userId: string, paymentId: string): Promise<void> {
  if (isRemote()) return rpcWrite('app_report_transfer', { p_payment_id: Number(paymentId) });
  await delay(300);
  const p = ownPayment(userId, paymentId);
  if (p.status === 'paid' || isReported(p)) return;
  if (p.status !== 'pending' && p.status !== 'failed') throw new AppError('ACTION_NOT_ALLOWED');
  Object.assign(p, { status: 'pending', reported_at: nowIso() });
  notifyAdmins('payment', 'Cần kiểm tra chuyển khoản', `${requireProfile(userId).full_name} báo đã chuyển ${fmtVND(p.amount)}.`, '/admin/cashier', `transfer-${p.id}-${uid()}`);
  emitChange();
}

/**
 * Looks at one open charge again and reloads the screens only when it changed. Covers what realtime misses
 * while the bank app is in front. A failed check is ignored: the next one tries again.
 */
export async function checkCharge(p: Pick<Payment, 'id' | 'status' | 'amount' | 'reported_at'>): Promise<void> {
  const changed = (now: Pick<Payment, 'status' | 'amount' | 'reported_at'> | null | undefined) =>
    !now || now.status !== p.status || Number(now.amount) !== p.amount || !!now.reported_at !== !!p.reported_at;
  if (!isRemote()) {
    releaseExpiredHolds();
    if (changed(db.payments.find((x) => x.id === p.id))) emitChange();
    return;
  }
  await releaseHolds();
  const { data, error } = await remoteClient().from('payments').select('status,amount,reported_at').eq('id', p.id).maybeSingle().retry(false);
  if (!error && changed(data)) refreshRemote();
}

/** Demo only: plays the bank's part so the whole flow can be tried without money. */
export async function simulateReceived(userId: string, paymentId: string): Promise<void> {
  if (isRemote()) throw new AppError('FORBIDDEN');
  await delay(600);
  settlePayment(ownPayment(userId, paymentId), 'bank_transfer');
  db.paymentSettings.gateway_last_at = nowIso();
  emitChange();
}

export async function setRefundAccount(userId: string, paymentId: string, account: string): Promise<void> {
  if (!account.trim() || account.length > 200) throw new AppError('VALIDATION');
  if (isRemote()) return rpcWrite('app_set_refund_account', { p_payment_id: Number(paymentId), p_account: account.trim() });
  await delay(300);
  const p = ownPayment(userId, paymentId);
  if (!p.refund_due) throw new AppError('STATE_CHANGED');
  p.refund_account = account.trim();
  notifyAdmins('payment', 'Có tài khoản nhận hoàn tiền', `${requireProfile(userId).full_name} đã gửi tài khoản nhận hoàn tiền.`, '/admin/cashier', `refund-account-${p.id}`);
  emitChange();
}

// ---------- services ----------

/** The doctor's services during an examination. The patient answers each one before anything is charged. */
export async function orderServices(userId: string, appointmentId: string, serviceIds: readonly string[]): Promise<void> {
  if (isRemote()) {
    await rpcWrite('app_order_services', { p_appointment_id: Number(appointmentId), p_service_ids: serviceIds.map(Number) });
    return;
  }
  await delay(300);
  const a = db.appointments.find((x) => x.id === appointmentId && doctorUser(x.doctor_id) === userId);
  if (!a) throw new AppError('NOT_FOUND');
  if (a.status !== 'confirmed' || (!a.started_at && !a.awaiting_results_at)) throw new AppError('ACTION_NOT_ALLOWED');
  if (!serviceIds.length || serviceIds.length > 30) throw new AppError('VALIDATION');
  const services = db.medicalServices.filter((s) => s.is_active && serviceIds.includes(s.id));
  if (services.length !== new Set(serviceIds).size) throw new AppError('NOT_FOUND');
  const open = db.serviceOrders.filter((o) => o.appointment_id === a.id && (o.status === 'proposed' || o.status === 'accepted'));
  const added = services.filter((s) => !open.some((o) => o.service_id === s.id));
  if (!added.length) throw new AppError('DUPLICATE_REQUEST');
  for (const s of added) {
    db.serviceOrders.push({
      id: nextOrderId(),
      appointment_id: a.id,
      patient_id: a.patient_id,
      doctor_id: a.doctor_id,
      service_id: s.id,
      name: s.name,
      price: s.price,
      status: 'proposed',
      payment_id: null,
      paid_at: null,
      decided_by: null,
      decided_at: null,
      done_at: null,
      created_at: nowIso(),
    });
  }
  const total = added.reduce((t, s) => t + s.price, 0);
  notify(a.patient_id, 'service_order', 'Bác sĩ đề nghị làm thêm dịch vụ', `${added.map((s) => s.name).join(', ')}. Tổng ${fmtVND(total)}. Bạn xem và chọn đồng ý hoặc không.`, `/client/services?id=${a.id}`, `service-${uid()}`);
  emitChange();
}

/** The answer for each ordered service, given by the patient, or by staff for someone without a phone. */
export async function decideServices(
  userId: string,
  appointmentId: string,
  answer: { accept: readonly string[]; decline: readonly string[] },
): Promise<void> {
  if (isRemote()) {
    return rpcWrite('app_decide_services', {
      p_appointment_id: Number(appointmentId),
      p_accept: answer.accept.map(Number),
      p_decline: answer.decline.map(Number),
    });
  }
  await delay(300);
  const me = requireProfile(userId);
  const a = db.appointments.find((x) => x.id === appointmentId);
  if (!a || (a.patient_id !== userId && doctorUser(a.doctor_id) !== userId && me.role !== 'admin')) throw new AppError('NOT_FOUND');
  if (a.status !== 'confirmed') throw new AppError('ACTION_NOT_ALLOWED');
  const ids = [...answer.accept, ...answer.decline];
  if (!ids.length || new Set(ids).size !== ids.length) throw new AppError('VALIDATION');
  const orders = db.serviceOrders.filter((o) => o.appointment_id === a.id && ids.includes(o.id));
  const canChange = (o: ServiceOrder) =>
    o.status === 'proposed' ||
    (o.status === 'accepted' &&
      answer.decline.includes(o.id) &&
      (!o.paid_at || o.price === 0) &&
      !db.payments.some((p) => p.id === o.payment_id && !!p.reported_at));
  if (orders.length !== ids.length || !orders.every(canChange)) throw new AppError('STATE_CHANGED');
  for (const o of orders) {
    Object.assign(o, { status: answer.accept.includes(o.id) ? 'accepted' : 'declined', decided_by: userId, decided_at: nowIso() });
  }
  chargeServices(a);
  if (userId === a.patient_id) {
    const names = (list: readonly string[]) => orders.filter((o) => list.includes(o.id)).map((o) => o.name).join(', ');
    const parts = [answer.accept.length ? `Đồng ý: ${names(answer.accept)}` : '', answer.decline.length ? `Không làm: ${names(answer.decline)}` : ''];
    notify(doctorUser(a.doctor_id), 'service_order', `${me.full_name} đã trả lời dịch vụ`, `${parts.filter(Boolean).join('. ')}.`, `/doctor/appointment/${a.id}`, `decide-${uid()}`);
  }
  emitChange();
}

/** Done, or could not be done (paid money goes back). Unpaid services only for emergencies. */
export async function finishService(userId: string, orderId: string, done: boolean): Promise<void> {
  if (isRemote()) return rpcWrite('app_finish_service', { p_order_id: Number(orderId), p_done: done });
  await delay(300);
  const o = db.serviceOrders.find((x) => x.id === orderId);
  const a = o && db.appointments.find((x) => x.id === o.appointment_id);
  if (!o || !a || (doctorUser(a.doctor_id) !== userId && requireProfile(userId).role !== 'admin')) throw new AppError('NOT_FOUND');
  if (o.status !== 'accepted' || a.status !== 'confirmed') throw new AppError('STATE_CHANGED');
  if (done) {
    if (!o.paid_at && a.priority !== 'emergency') throw new AppError('PAYMENT_REQUIRED');
    Object.assign(o, { status: 'done', done_at: nowIso() });
  } else {
    o.status = 'cancelled';
    const paid = o.paid_at && o.price > 0 ? db.payments.find((p) => p.id === o.payment_id && p.status === 'paid') : undefined;
    if (paid) {
      Object.assign(paid, { refund_due: Math.min(paid.amount - paid.refunded_amount, (paid.refund_due ?? 0) + o.price), refund_reason: 'service_not_done' });
      notify(a.patient_id, 'payment', 'Sẽ hoàn tiền dịch vụ chưa làm', `${o.name} không thực hiện được. Phòng khám sẽ hoàn ${fmtVND(o.price)}.`, '/client/payments', `undone-${o.id}`);
    } else {
      chargeServices(a);
    }
  }
  emitChange();
}

// ---------- administrators ----------

const anyPayment = (id: string) => {
  const p = db.payments.find((x) => x.id === id);
  if (!p) throw new AppError('NOT_FOUND');
  return p;
};

const audit = (adminId: string, action: Parameters<typeof writeAuditLog>[0]['action'], entityId: string, afterData: Record<string, unknown>, reason = '') =>
  writeAuditLog({ actorId: adminId, actorRole: 'admin', action, entityType: 'payment', entityId, afterData, reason });

function receive(adminId: string, p: Payment, method: PaymentMethod) {
  settlePayment(p, method);
  audit(adminId, 'receive_payment', p.id, { amount: p.amount, method, type: p.payment_type });
}

/** Money for this charge has arrived (transfer found in the statement, or paid at the desk). */
export async function adminReceivePayment(adminId: string, paymentId: string, method: PaymentMethod): Promise<void> {
  if (isRemote()) return rpcWrite('app_admin_receive_payment', { p_payment_id: Number(paymentId), p_method: method });
  await delay(300);
  requireAdmin(adminId);
  receive(adminId, anyPayment(paymentId), method);
  emitChange();
}

/** The reported transfer is not in the bank statement. */
export async function adminRejectTransfer(adminId: string, paymentId: string, note: string): Promise<void> {
  if (!note.trim()) throw new AppError('REASON_REQUIRED');
  if (isRemote()) return rpcWrite('app_admin_reject_transfer', { p_payment_id: Number(paymentId), p_note: note.trim() });
  await delay(300);
  requireAdmin(adminId);
  const p = anyPayment(paymentId);
  const a = db.appointments.find((x) => x.id === p.appointment_id);
  if (!a || !isReported(p)) throw new AppError('STATE_CHANGED');
  p.reported_at = null;
  if (a.status === 'cancelled' || a.status === 'no_show') p.status = 'failed';
  notify(a.patient_id, 'payment', 'Phòng khám chưa nhận được tiền', `Khoản ${fmtVND(p.amount)} chưa về tài khoản. ${note.trim()}`, '/client/payments', `rejected-${uid()}`);
  audit(adminId, 'reject_transfer', p.id, { amount: p.amount }, note);
  if (a.status === 'pending' && a.hold_expires_at) {
    const mustDeposit = db.noShowPolicy.enabled && db.patientRiskFlags.some((f) => f.patient_id === a.patient_id && f.require_deposit);
    if (mustDeposit) {
      Object.assign(a, { status: 'cancelled', cancel_reason: 'Chưa nhận được tiền đặt cọc', updated_at: nowIso() });
      releaseSlot(a);
      logEvent(a, 'cancel', 'admin', { reason: a.cancel_reason });
      closeMoney(a, 'admin');
    } else {
      Object.assign(a, { hold_expires_at: null, updated_at: nowIso() });
    }
  }
  emitChange();
}

/**
 * Money that arrived but did not match a charge by itself.
 * `paymentId`: count it for this charge, with the amount that really arrived (too much → to refund; too little for
 * the fee → the rest is collected at the desk; a service must be paid in full).
 * `note`: it was dealt with outside the app, and how.
 */
export async function adminResolveBankTransaction(
  adminId: string,
  transactionId: string,
  answer: { paymentId: string } | { note: string },
): Promise<void> {
  if ('note' in answer && !answer.note.trim()) throw new AppError('REASON_REQUIRED');
  if (isRemote()) {
    return rpcWrite('app_admin_resolve_bank_transaction', {
      p_id: Number(transactionId),
      ...('note' in answer
        ? { p_action: 'dismiss', p_payment_id: null, p_note: answer.note.trim() }
        : { p_action: 'accept', p_payment_id: Number(answer.paymentId), p_note: '' }),
    });
  }
  await delay(300);
  requireAdmin(adminId);
  const t = db.bankTransactions.find((x) => x.id === transactionId);
  if (!t) throw new AppError('NOT_FOUND');
  if (t.status !== 'review') throw new AppError('STATE_CHANGED');
  const resolved = { resolved_by: adminId, resolved_at: nowIso() };
  if ('note' in answer) {
    Object.assign(t, { ...resolved, status: 'dismissed', note: answer.note.trim() });
    writeAuditLog({ actorId: adminId, actorRole: 'admin', action: 'dismiss_bank_transaction', entityType: 'bank_transaction', entityId: t.id, afterData: { amount: t.amount, reason: t.reason }, reason: answer.note });
    emitChange();
    return;
  }
  const p = anyPayment(answer.paymentId);
  if (p.status !== 'pending' && p.status !== 'failed') throw new AppError('STATE_CHANGED');
  if (p.payment_type === 'service' && t.amount < p.amount) throw new AppError('VALIDATION');
  const over = t.amount - p.amount;
  p.amount = t.amount;
  settlePayment(p, 'bank_transfer');
  if (p.payment_type === 'service' && over > 0) {
    Object.assign(p, { refund_due: Math.min(p.amount, (p.refund_due ?? 0) + over), refund_reason: p.refund_reason || 'overpaid' });
  }
  Object.assign(t, { ...resolved, status: 'matched', payment_id: p.id });
  audit(adminId, 'receive_payment', p.id, { amount: t.amount, method: 'bank_transfer', type: p.payment_type, bank_transaction: t.id });
  emitChange();
}

export interface BankSyncResult {
  /** Transfers SePay listed. */
  checked: number;
  /** New to the app: `matched` of them paid a charge, the others wait for an administrator. */
  added: number;
  matched: number;
  /** Could not be recorded. */
  failed: number;
  /** There were too many to look at in one go. */
  more: boolean;
}

/** Asks SePay for the transfers of the last 7 days and records those its messages never brought. */
export async function adminSyncBank(adminId: string): Promise<BankSyncResult> {
  if (!isRemote()) {
    requireAdmin(adminId);
    throw new AppError('BANK_SYNC_OFF');
  }
  try {
    return await invoke<BankSyncResult>('sepay-sync', { missing: 'BANK_SYNC_OFF', failed: 'BANK_SYNC_FAILED' });
  } finally {
    // Also after a failure: some transfers may already be recorded.
    refreshRemote();
  }
}

/** Takes the unpaid part of the consultation fee at the desk. */
export async function adminCollectFee(adminId: string, appointmentId: string, method: PaymentMethod): Promise<void> {
  if (isRemote()) {
    await rpcWrite('app_admin_collect_fee', { p_appointment_id: Number(appointmentId), p_method: method });
    return;
  }
  await delay(300);
  requireAdmin(adminId);
  const a = db.appointments.find((x) => x.id === appointmentId);
  const view = a && appointmentView(a);
  if (!a || !view) throw new AppError('NOT_FOUND');
  if (a.status === 'cancelled' || a.status === 'no_show') throw new AppError('ACTION_NOT_ALLOWED');
  const open = openFeeCharge(a.id, db.payments);
  if (open?.reported_at) throw new AppError('TRANSFER_PENDING');
  const due = feeLeft(view, db.payments);
  if (due <= 0) throw new AppError('STATE_CHANGED');
  const charge = open ?? addPayment(a, due, 'consultation', method);
  Object.assign(charge, { amount: due, payment_type: 'consultation' });
  receive(adminId, charge, method);
  emitChange();
}

/** Records money already given back outside the app. A different amount than owed needs a note. */
export async function adminRefund(adminId: string, paymentId: string, amount: number, note: string): Promise<void> {
  if (isRemote()) return rpcWrite('app_admin_refund', { p_payment_id: Number(paymentId), p_amount: amount, p_note: note.trim() });
  await delay(300);
  requireAdmin(adminId);
  const p = anyPayment(paymentId);
  const a = db.appointments.find((x) => x.id === p.appointment_id);
  const view = a && appointmentView(a);
  if (p.status !== 'paid' || !a || !view) throw new AppError('STATE_CHANGED');
  const due = p.refund_due ?? 0;
  if (!isAmount(amount) || amount > p.amount - p.refunded_amount || (amount === 0 && due === 0)) throw new AppError('VALIDATION');
  if (amount !== due && !note.trim()) throw new AppError('REASON_REQUIRED');
  p.refunded_amount += amount;
  p.refund_due = 0;
  p.refund_reason = p.refund_reason || 'other';
  if (amount > 0) p.refunded_at = nowIso();
  if (p.refunded_amount >= p.amount) p.status = 'refunded';
  if (p.payment_type !== 'service' && amount > 0) {
    const kept = db.payments
      .filter((x) => x.appointment_id === a.id && x.payment_type !== 'service' && x.status === 'paid')
      .reduce((t, x) => t + x.amount - x.refunded_amount, 0);
    a.payment_status = kept <= 0 ? 'refunded' : kept >= (a.fee_vnd ?? view.doctor.doctor.consultation_fee) ? 'paid' : 'deposit_paid';
    a.updated_at = nowIso();
  }
  audit(adminId, 'refund_payment', p.id, { refunded_now: amount }, note);
  notify(
    p.patient_id,
    'payment',
    amount > 0 ? 'Đã hoàn tiền' : 'Kết quả xem xét hoàn tiền',
    `${amount > 0 ? `Phòng khám đã hoàn ${fmtVND(amount)} cho lịch hẹn #${a.id}.` : `Khoản ${fmtVND(p.amount)} của lịch hẹn #${a.id} không được hoàn.`}${note.trim() ? ` Ghi chú: ${note.trim()}` : ''}`,
    '/client/payments',
    `refund-${p.id}-${uid()}`,
  );
  emitChange();
}

export type MedicalServiceInput = Pick<MedicalService, 'name' | 'description' | 'price' | 'is_active'>;

export async function adminSaveService(adminId: string, input: MedicalServiceInput, id?: string): Promise<void> {
  const name = input.name.trim();
  if (!name || name.length > 120 || input.description.length > 500 || !isAmount(input.price)) throw new AppError('VALIDATION');
  if (isRemote()) {
    await rpcWrite('app_admin_save_service', {
      p_id: id ? Number(id) : null,
      p_name: name,
      p_description: input.description.trim(),
      p_price: input.price,
      p_is_active: input.is_active,
    });
    return;
  }
  await delay(300);
  requireAdmin(adminId);
  if (db.medicalServices.some((s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) throw new AppError('NAME_TAKEN');
  const values = { name, description: input.description.trim(), price: input.price, is_active: input.is_active };
  const existing = db.medicalServices.find((s) => s.id === id);
  if (id && !existing) throw new AppError('NOT_FOUND');
  if (existing) Object.assign(existing, values);
  else db.medicalServices.push({ id: `sv-${uid()}`, ...values });
  writeAuditLog({ actorId: adminId, actorRole: 'admin', action: 'save_service', entityType: 'medical_service', entityId: id ?? name, afterData: values });
  emitChange();
}

/** An empty account number switches online payment off. */
export async function adminSavePaymentSettings(adminId: string, input: BankAccount): Promise<void> {
  const account = input.account_number.replace(/\s/g, '').toUpperCase();
  const next: BankAccount = account
    ? { bank_bin: input.bank_bin, bank_name: input.bank_name.trim(), account_number: account, account_name: input.account_name.trim() }
    : { bank_bin: '', bank_name: '', account_number: '', account_name: '' };
  if (account && (!/^\d{6}$/.test(next.bank_bin) || !/^[A-Z0-9]{4,19}$/.test(account) || next.account_name.length < 2 || next.account_name.length > 60)) {
    throw new AppError('VALIDATION');
  }
  if (isRemote()) {
    return rpcWrite('app_admin_save_payment_settings', {
      p_bank_bin: next.bank_bin,
      p_bank_name: next.bank_name,
      p_account_number: next.account_number,
      p_account_name: next.account_name,
    });
  }
  await delay(300);
  requireAdmin(adminId);
  writeAuditLog({ actorId: adminId, actorRole: 'admin', action: 'update_payment_settings', entityType: 'payment_settings', entityId: 'default', beforeData: { ...db.paymentSettings }, afterData: { ...next } });
  // SePay may still be watching the old account, so automatic confirmation starts again from "not connected".
  const { bank_bin, account_number, auto_confirm, gateway_last_at, gateway_test } = db.paymentSettings;
  const same = bank_bin === next.bank_bin && account_number === next.account_number;
  db.paymentSettings = { ...next, auto_confirm: same && auto_confirm, gateway_last_at: same ? gateway_last_at : null, gateway_test: same && gateway_test };
  emitChange();
}

/** Only changes what patients read; money reported by SePay is always recorded. Needs one message from SePay first. */
export async function adminSetAutoConfirm(adminId: string, on: boolean): Promise<void> {
  if (isRemote()) return rpcWrite('app_admin_set_auto_confirm', { p_on: on });
  await delay(300);
  requireAdmin(adminId);
  const settings = db.paymentSettings;
  if (on && !onlinePaymentOn(settings)) throw new AppError('ONLINE_PAYMENT_OFF');
  if (on && !settings.gateway_last_at) throw new AppError('ACTION_NOT_ALLOWED');
  if (settings.auto_confirm === on) return;
  writeAuditLog({ actorId: adminId, actorRole: 'admin', action: 'update_payment_settings', entityType: 'payment_settings', entityId: 'default', beforeData: { auto_confirm: !on }, afterData: { auto_confirm: on } });
  db.paymentSettings = { ...settings, auto_confirm: on };
  emitChange();
}
