/** Money the app could not match by itself, on the demo data. The server's side is tested in supabase/dev/test_payments.sql. */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { createClient } from '@supabase/supabase-js';

import { bookAppointment } from '../src/core/data/clinic-repository';
import { adminResolveBankTransaction, adminSavePaymentSettings, adminSetAutoConfirm, adminSyncBank } from '../src/core/data/payment-repository';
import { addPayment } from '../src/core/data/payment-store';
import { configureRemote } from '../src/core/data/remote';
import { db, resetDb } from '../src/core/data/store';
import { isSlotBookable } from '../src/core/domain/appointment-rules';
import { AppError, type AppErrorCode } from '../src/core/errors';

const code = (expected: AppErrorCode) => (e: unknown) => e instanceof AppError && e.code === expected;

function arrive(amount: number) {
  const id = String(db.bankTransactions.length + 1);
  db.bankTransactions.push({ ...db.bankTransactions[0], id, provider_tx_id: `test-${id}`, amount, status: 'review', reason: 'no_code', payment_id: null });
  return db.bankTransactions[db.bankTransactions.length - 1];
}

/** A booking that waits for its fee. */
async function prepaid() {
  const slot = db.slots.find((s) => isSlotBookable(s) && !s.is_locked && db.doctors.some((d) => d.id === s.doctor_id && d.is_active && d.consultation_fee > 100_000));
  assert.ok(slot);
  const { appointment } = await bookAppointment('u-p1', slot.id, 'Khám', { pay: 'full' });
  const charge = db.payments.find((p) => p.appointment_id === appointment.id);
  assert.ok(charge);
  return { appointment: db.appointments.find((a) => a.id === appointment.id)!, charge, fee: charge.amount };
}

describe('Money that did not match by itself', () => {
  beforeEach(() => resetDb());

  it('exact amount: pays the charge and confirms the booking, once', async () => {
    const { appointment, charge, fee } = await prepaid();
    assert.equal(appointment.status, 'pending');
    const t = arrive(fee);
    await adminResolveBankTransaction('u-admin', t.id, { paymentId: charge.id });
    assert.equal(charge.status, 'paid');
    assert.equal(charge.refund_due, 0);
    assert.equal(appointment.status, 'confirmed');
    assert.equal(appointment.payment_status, 'paid');
    assert.equal(t.status, 'matched');
    assert.equal(t.payment_id, charge.id);
    await assert.rejects(() => adminResolveBankTransaction('u-admin', t.id, { paymentId: charge.id }), code('STATE_CHANGED'));
  });

  it('too much: the difference is owed back', async () => {
    const { appointment, charge, fee } = await prepaid();
    await adminResolveBankTransaction('u-admin', arrive(fee + 50_000).id, { paymentId: charge.id });
    assert.equal(charge.amount, fee + 50_000);
    assert.equal(charge.refund_due, 50_000);
    assert.equal(charge.refund_reason, 'overpaid');
    assert.equal(appointment.payment_status, 'paid');
  });

  it('too little for the fee: confirms the booking, the rest is collected at the desk', async () => {
    const { appointment, charge, fee } = await prepaid();
    await adminResolveBankTransaction('u-admin', arrive(fee - 50_000).id, { paymentId: charge.id });
    assert.equal(charge.amount, fee - 50_000);
    assert.equal(charge.refund_due, 0);
    assert.equal(appointment.status, 'confirmed');
    assert.equal(appointment.payment_status, 'deposit_paid');
  });

  it('too little for a service: refused, and nothing changes', async () => {
    const { appointment } = await prepaid();
    const service = addPayment(appointment, 120_000, 'service');
    const t = arrive(100_000);
    await assert.rejects(() => adminResolveBankTransaction('u-admin', t.id, { paymentId: service.id }), code('VALIDATION'));
    assert.equal(service.status, 'pending');
    assert.equal(service.amount, 120_000);
    assert.equal(t.status, 'review');
  });

  it('is closed only with a note, and only by an administrator', async () => {
    const t = arrive(70_000);
    await assert.rejects(() => adminResolveBankTransaction('u-admin', t.id, { note: '  ' }), code('REASON_REQUIRED'));
    await assert.rejects(() => adminResolveBankTransaction('u-p1', t.id, { note: 'Đã chuyển trả' }), code('FORBIDDEN'));
    assert.equal(t.status, 'review');
    await adminResolveBankTransaction('u-admin', t.id, { note: 'Đã chuyển trả' });
    assert.equal(t.status, 'dismissed');
    assert.equal(t.note, 'Đã chuyển trả');
  });
});

describe('Connection to SePay', () => {
  beforeEach(() => resetDb());

  it('starts over when the account changes', async () => {
    const account = { bank_bin: '970422', bank_name: 'MB Bank', account_number: '0123456789', account_name: 'PHONG KHAM' };
    await adminSavePaymentSettings('u-admin', account);
    assert.equal(db.paymentSettings.auto_confirm, false);
    assert.equal(db.paymentSettings.gateway_last_at, null);
    await assert.rejects(() => adminSetAutoConfirm('u-admin', true), code('ACTION_NOT_ALLOWED'));

    Object.assign(db.paymentSettings, { gateway_last_at: new Date().toISOString(), gateway_test: true });
    await adminSetAutoConfirm('u-admin', true);
    await adminSavePaymentSettings('u-admin', { ...account, account_name: 'PHONG KHAM MOI' });
    assert.equal(db.paymentSettings.auto_confirm, true);
    assert.equal(db.paymentSettings.gateway_test, true);
    await adminSavePaymentSettings('u-admin', { ...account, account_number: '9876543210' });
    assert.equal(db.paymentSettings.auto_confirm, false);
    assert.equal(db.paymentSettings.gateway_test, false);
  });

  it('has nothing to look up in the demo', async () => {
    await assert.rejects(() => adminSyncBank('u-admin'), code('BANK_SYNC_OFF'));
    await assert.rejects(() => adminSyncBank('u-p1'), code('FORBIDDEN'));
  });
});

/** Last in this file: from here on the repositories talk to a (pretend) server. */
describe('Looking up missed transfers on the server', () => {
  it('sends what the Edge Function needs and turns its answers into app errors', async () => {
    let answer: () => Response = () => Response.json({ checked: 3, added: 2, matched: 1, failed: 0, more: false });
    const calls: { url: string; headers: Headers }[] = [];
    const client = createClient('https://example.supabase.co', 'sb_publishable_example', {
      accessToken: async () => 'admin-session', // stands for a signed-in administrator
      global: {
        fetch: async (url, init) => {
          calls.push({ url: String(url), headers: new Headers(init?.headers) });
          return answer();
        },
      },
    });
    configureRemote(client, null as never);

    assert.equal((await adminSyncBank('u-admin')).added, 2);
    assert.equal(calls[0].url, 'https://example.supabase.co/functions/v1/sepay-sync');
    assert.equal(calls[0].headers.get('apikey'), 'sb_publishable_example');
    assert.equal(calls[0].headers.get('authorization'), 'Bearer admin-session');

    answer = () => Response.json({ error: 'TOO_MANY_REQUESTS' }, { status: 409 });
    await assert.rejects(() => adminSyncBank('u-admin'), code('TOO_MANY_REQUESTS'));
    // Supabase's own answer when the function was not deployed.
    answer = () => Response.json({ code: 'NOT_FOUND', message: 'Requested function was not found' }, { status: 404 });
    await assert.rejects(() => adminSyncBank('u-admin'), code('BANK_SYNC_OFF'));
    answer = () => new Response('<html>', { status: 546 });
    await assert.rejects(() => adminSyncBank('u-admin'), code('BANK_SYNC_FAILED'));
    answer = () => {
      throw new TypeError('Network request failed');
    };
    // Nothing is queued, so this must not be reported as NETWORK_ERROR.
    await assert.rejects(() => adminSyncBank('u-admin'), code('BANK_SYNC_FAILED'));
  });
});
