import { randomInt, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { startBooking } from '@/features/booking/start-booking';
import { quoteBooking } from '@/features/booking/quote';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { PaystackPaymentProvider, dbRecipientCache } from '@/features/booking/payments/paystack-provider';
import { handlePaymentWebhook } from '@/features/booking/payments/webhook';
import { signWebhook } from '@/features/booking/payments/signature';
import { refundPayment, refundsJob } from '@/features/jobs/refunds';
import { payoutDriver, retryPayout } from '@/features/settlement/payouts';
import { listNeedsAttention } from '@/features/settlement/needs-attention';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { formatNaira } from '@/lib/money';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const SECRET = 'sk_test_0123456789abcdef0123456789abcdef';
const NOW = new Date('2026-12-02T09:00:00Z');
const created: string[] = [];
const notifier = new FakeNotifier(db);
const payments = new PaystackPaymentProvider({ secretKey: SECRET, recipients: dbRecipientCache(db) });
const deps = { db, payments, notifier, now: () => NOW };

// ---------- a routed fetch stub: never reaches api.paystack.co ----------
type Route = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;
let routes: Route[];
let hits: string[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json({ status: true, message: 'ok', data });

const realFetch = globalThis.fetch;
const LOCAL_SUPABASE = new URL(process.env.SUPABASE_URL!).origin;

beforeEach(() => {
  routes = [];
  hits = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(u instanceof Request ? u.url : String(u));
    // supabase-js shares the global fetch: local Supabase passes through; everything else must be Paystack.
    if (url.origin === LOCAL_SUPABASE) return realFetch(u, init);
    expect(url.origin).toBe('https://api.paystack.co');
    hits.push(`${init.method ?? 'GET'} ${url.pathname}`);
    for (const r of routes) {
      const res = await r(url, init);
      if (res) return res;
    }
    return json({ status: false, message: 'Not found' }, 404);
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await db.from('driver_applications').update({ bank_verified_at: null }).in('user_id', created);
  for (const id of created.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
});
const on = (method: string, path: string | RegExp, reply: (url: URL, init: RequestInit) => Response) =>
  routes.push((url, init) =>
    (init.method ?? 'GET') === method && (typeof path === 'string' ? url.pathname === path : path.test(url.pathname))
      ? reply(url, init)
      : undefined,
  );

// ---------- data helpers ----------
async function makeUser(opts: { driver?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Okafor', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id);
  if (e) throw e;
  if (opts.driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `T${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
      bank_code: '058', bank_account_number: `01${randomInt(10000000, 99999999)}`, bank_account_name: 'BISI LAWAL',
      bank_verified_at: NOW.toISOString(),
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

const oneOff: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: true, hasAc: true, quietRide: false,
};

/** A held booking paid through (stubbed) Paystack. Returns the payment reference and its amount. */
async function heldBooking(): Promise<{ reference: string; amount: number }> {
  const driver = await makeUser({ driver: true });
  const r = await postTrip({ db, maps: new FakeMapsProvider(), now: () => NOW }, driver, oneOff);
  if (!r.ok) throw new Error(r.message);
  const { data: inst } = await db.from('trip_instances').select('id').eq('trip_id', r.tripId).limit(1).single();
  const p = await makeUser();
  const input = { instanceId: inst!.id, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const };
  const q = await quoteBooking({ db, now: () => NOW }, p, input);
  if (!q.ok) throw new Error(q.message);
  on('POST', '/transaction/initialize', (_u, init) => {
    // Paystack appends trxref and reference itself; ours would repeat the key and the return page would get an array.
    expect(JSON.parse(String(init.body)).callback_url).toBe('http://localhost:3000/bookings/return');
    return ok({ authorization_url: 'https://checkout.paystack.com/x', access_code: 'x' });
  });
  const b = await startBooking(deps, p, { ...input, expectedTotalKobo: q.quote.totalKobo });
  if (!b.ok) throw new Error(b.message);
  expect(b.authorizationUrl).toBe('https://checkout.paystack.com/x');
  return { reference: b.reference, amount: q.quote.totalKobo };
}
/**
 * Paystack's view of one transaction's refunds: verify gives the transaction id, and the refund list (filtered by our
 * reference) carries that id on each entry, as lookupRefund requires.
 */
const TX_ID = 4099260516;
function onRefunds(reference: string, entries: () => Array<Record<string, unknown>>) {
  on('GET', `/transaction/verify/${reference}`, () => ok({ id: TX_ID, status: 'success', reference, amount: 50000 }));
  on('GET', '/refund', (url) => {
    expect(url.searchParams.get('transaction')).toBe(reference);
    expect(url.searchParams.get('perPage')).toBe('100');
    return ok(entries().map((e) => ({ transaction: TX_ID, ...e })));
  });
  // With a stored Paystack refund id, lookupRefund reads that refund directly.
  on('GET', /^\/refund\/[^/]+$/, (url) => {
    const id = url.pathname.split('/').pop();
    const hit = entries().find((e) => String(e.id) === id);
    return hit ? ok({ transaction: TX_ID, ...hit }) : json({ status: false, message: 'Refund not found' }, 404);
  });
}
const paidOnPaystack = (reference: string, amount: number) =>
  on('GET', `/transaction/verify/${reference}`, () =>
    ok({ status: 'success', reference, amount, currency: 'NGN', gateway_response: 'Successful' }));

async function ledgerTxns(reference: string) {
  const { data: pay } = await db.from('payments').select('id, status').eq('reference', reference).single();
  const { data } = await db.from('ledger_entries').select('txn_id').eq('payment_id', pay!.id);
  return { status: pay!.status, txns: new Set((data ?? []).map((r) => r.txn_id)).size };
}

/** A paid payment owed `kobo` back, with a pending refund claim made at claimAt. */
async function claimedRefund(kobo: number, claimAt: Date) {
  const passenger = await makeUser();
  const reference = `ss_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const { data: p, error } = await db.from('payments')
    .insert({ reference, passenger_id: passenger, amount_kobo: kobo, provider: 'paystack', status: 'success' })
    .select('id').single();
  if (error) throw error;
  const txn = randomUUID();
  const { error: le } = await db.from('ledger_entries').insert([
    { txn_id: txn, account: 'paystack_cash', payment_id: p.id, debit_kobo: kobo, credit_kobo: 0 },
    { txn_id: txn, account: 'refund_payable', payment_id: p.id, credit_kobo: kobo, debit_kobo: 0 },
  ]);
  if (le) throw le;
  const refundRef = `rf_${randomUUID()}`;
  const { error: se } = await db.rpc('start_refund', { p_payment: p.id, p_refund_ref: refundRef, p_now: claimAt.toISOString() });
  if (se) throw se;
  return { paymentId: p.id as string, reference, refundRef };
}
async function owed(paymentId: string) {
  const { data } = await db.from('ledger_entries').select('credit_kobo, debit_kobo').eq('payment_id', paymentId).eq('account', 'refund_payable');
  return (data ?? []).reduce((a, x) => a + Number(x.credit_kobo) - Number(x.debit_kobo), 0);
}
async function refundRow(refundRef: string) {
  const { data } = await db.from('refunds').select('status, provider_ref').eq('refund_ref', refundRef).single();
  return data!;
}

/** Credits a driver's available balance and claims a payout (start_payout), left pending. */
async function pendingPayout(kobo: number) {
  const driver = await makeUser({ driver: true });
  const txn = randomUUID();
  const { error } = await db.from('ledger_entries').insert([
    { txn_id: txn, account: 'driver_available', driver_id: driver, credit_kobo: kobo, debit_kobo: 0 },
    { txn_id: txn, account: 'platform_fees', debit_kobo: kobo, credit_kobo: 0 },
  ]);
  if (error) throw error;
  const transferRef = `tr_${randomUUID()}`;
  const { data: id, error: e } = await db.rpc('start_payout', {
    p_driver: driver, p_amount: kobo, p_ref: transferRef, p_now: NOW.toISOString(),
  });
  if (e) throw e;
  return { driver, payoutId: id as string, transferRef };
}
async function payoutRow(id: string) {
  const { data } = await db.from('payouts').select('status, failure_reason').eq('id', id).single();
  return data!;
}
async function balance(driver: string, account: string) {
  const { data } = await db.from('ledger_entries').select('credit_kobo, debit_kobo').eq('driver_id', driver).eq('account', account);
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}

const webhook = (body: unknown, secret = SECRET) => {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return handlePaymentWebhook(deps, { raw, signature: signWebhook(raw, secret), secret: SECRET });
};

// ---------- tests ----------
describe('concurrent confirm (Review Focus 1)', () => {
  it('a webhook and a job confirming the same Paystack payment at once post one ledger txn', async () => {
    const { reference, amount } = await heldBooking();
    paidOnPaystack(reference, amount);
    const out = await Promise.all([confirmPayment(deps, reference), confirmPayment(deps, reference)]);
    expect(out.map((o) => o.status).sort()).toEqual(['already_processed', 'confirmed']);
    expect(await ledgerTxns(reference)).toEqual({ status: 'success', txns: 1 });
  });
});

describe('Paystack webhook', () => {
  it('a bad signature is 401 and changes nothing', async () => {
    const { reference, amount } = await heldBooking();
    paidOnPaystack(reference, amount);
    const body = { event: 'charge.success', data: { reference, amount, status: 'success' } };
    const res = await webhook(body, process.env.PAYMENT_SECRET_KEY!);
    expect(res.status).toBe(401);
    const missing = await handlePaymentWebhook(deps, { raw: JSON.stringify(body), signature: null, secret: SECRET });
    expect(missing.status).toBe(401);
    expect(await ledgerTxns(reference)).toEqual({ status: 'initialized', txns: 0 });
  });

  it('a replayed charge.success confirms and posts once', async () => {
    const { reference, amount } = await heldBooking();
    paidOnPaystack(reference, amount);
    const body = { event: 'charge.success', data: { reference, amount: 1, status: 'success' } };
    expect((await webhook(body)).status).toBe(200);
    expect((await webhook(body)).status).toBe(200);
    expect(await ledgerTxns(reference)).toEqual({ status: 'success', txns: 1 });
  });

  it('transfer.failed marks the pending payout failed (truth from transfer/verify) and returns the money', async () => {
    const p = await pendingPayout(150000);
    on('GET', `/transfer/verify/${p.transferRef}`, () =>
      ok({ status: 'failed', reference: p.transferRef, transfer_code: 'TRF_x', amount: 150000 }));
    const res = await webhook({ event: 'transfer.failed', data: { reference: p.transferRef, status: 'failed', amount: 150000 } });
    expect(res.status).toBe(200);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: 'failed' });
    expect((await payoutRow(p.payoutId)).failure_reason).toMatch(/failed/);
    expect(await balance(p.driver, 'transfers_in_transit')).toBe(0);
    expect(await balance(p.driver, 'driver_available')).toBe(150000);
    // A replay finds nothing pending and changes nothing.
    expect((await webhook({ event: 'transfer.failed', data: { reference: p.transferRef } })).status).toBe(200);
    expect(await balance(p.driver, 'driver_available')).toBe(150000);
  });

  it('transfer.success marks the pending payout paid; a later transfer.reversed posts one reversal and re-pays next run', async () => {
    const p = await pendingPayout(150000);
    let status = 'success';
    on('GET', `/transfer/verify/${p.transferRef}`, () => ok({ status, reference: p.transferRef, transfer_code: 'TRF_x' }));
    expect((await webhook({ event: 'transfer.success', data: { reference: p.transferRef } })).status).toBe(200);
    expect((await payoutRow(p.payoutId)).status).toBe('paid');
    expect(await balance(p.driver, 'driver_available')).toBe(0);

    status = 'reversed';
    const reversed = { event: 'transfer.reversed', data: { reference: p.transferRef, status: 'reversed' } };
    // A replay racing the first delivery, then one more replay: one reversal only.
    const res = await Promise.all([webhook(reversed), webhook(reversed)]);
    expect(res.map((r) => r.status)).toEqual([200, 200]);
    expect((await webhook(reversed)).status).toBe(200);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: 'reversed' });
    expect(await balance(p.driver, 'driver_available')).toBe(150000);
    expect(await balance(p.driver, 'transfers_in_transit')).toBe(0);
    const { data: rows } = await db.from('ledger_entries').select('txn_id, debit_kobo, credit_kobo').eq('payout_id', p.payoutId);
    expect(new Set(rows!.map((r) => r.txn_id)).size).toBe(3); // start, finish, one reversal
    expect(rows!.reduce((a, r) => a + Number(r.debit_kobo), 0)).toBe(rows!.reduce((a, r) => a + Number(r.credit_kobo), 0));
    const { data: notes } = await db.from('notifications').select('body').eq('user_id', p.driver).eq('kind', 'payout_failed');
    expect(notes!.map((n) => n.body)).toEqual([`Your payout of ${formatNaira(150000)} couldn't be completed. It's back in your balance.`]);

    // The next payout run pays the driver again, with a new transferRef.
    const { data: due } = await db.rpc('due_payouts', { p_now: NOW.toISOString() });
    expect((due as Array<{ driver_id: string }>).map((d) => d.driver_id)).toContain(p.driver);
    const sent: string[] = [];
    on('POST', '/transferrecipient', () => ok({ recipient_code: 'RCP_again', type: 'nuban' }));
    on('POST', '/transfer', (_u, init) => {
      sent.push(JSON.parse(String(init.body)).reference);
      return ok({ status: 'success', transfer_code: 'TRF_2' });
    });
    expect(await payoutDriver(deps, p.driver, 100000)).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toBe(p.transferRef);
    expect(await balance(p.driver, 'driver_available')).toBe(0);
  });

  it('transfer.failed for a paid payout is not reversed when Paystack still says success', async () => {
    const p = await pendingPayout(150000);
    on('GET', `/transfer/verify/${p.transferRef}`, () => ok({ status: 'success', reference: p.transferRef }));
    await webhook({ event: 'transfer.success', data: { reference: p.transferRef } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await webhook({ event: 'transfer.failed', data: { reference: p.transferRef } })).status).toBe(200);
    expect((await payoutRow(p.payoutId)).status).toBe('paid');
    expect(await balance(p.driver, 'driver_available')).toBe(0);
  });

  it('a transfer/verify outage while reversing a paid payout throws (500) so Paystack retries; nothing is posted', async () => {
    const p = await pendingPayout(150000);
    let down = false;
    on('GET', `/transfer/verify/${p.transferRef}`, () => (down ? json({ status: false }, 500) : ok({ status: 'success', reference: p.transferRef })));
    await webhook({ event: 'transfer.success', data: { reference: p.transferRef } });
    down = true;
    await expect(webhook({ event: 'transfer.reversed', data: { reference: p.transferRef } })).rejects.toThrow(/Paystack/);
    expect((await payoutRow(p.payoutId)).status).toBe('paid');
  });

  it('transfer.success for a payout we recorded as failed is logged for staff', async () => {
    const p = await pendingPayout(150000);
    on('GET', `/transfer/verify/${p.transferRef}`, () => ok({ status: 'failed', reference: p.transferRef }));
    await webhook({ event: 'transfer.failed', data: { reference: p.transferRef } });
    expect((await payoutRow(p.payoutId)).status).toBe('failed');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await webhook({ event: 'transfer.success', data: { reference: p.transferRef } })).status).toBe(200);
    expect(err.mock.calls.flat().join(' ')).toContain(p.transferRef);
    expect((await payoutRow(p.payoutId)).status).toBe('failed');
  });

  it('transfer.* for an unknown reference is 200 without a Paystack call', async () => {
    expect((await webhook({ event: 'transfer.success', data: { reference: 'tr_unknown' } })).status).toBe(200);
    expect(hits).toEqual([]);
  });

  it('refund.processed finalises the one pending claim for that payment (truth from the refund list)', async () => {
    const r = await claimedRefund(50000, NOW);
    onRefunds(r.reference, () => [{ id: 3018284, amount: 50000, status: 'processed', createdAt: new Date(NOW.getTime() + 5000).toISOString() }]);
    const res = await webhook({ event: 'refund.processed', data: { status: 'processed', transaction_reference: r.reference, amount: 50000 } });
    expect(res.status).toBe(200);
    expect(await refundRow(r.refundRef)).toEqual({ status: 'succeeded', provider_ref: '3018284' });
    // A replay is a no-op.
    expect((await webhook({ event: 'refund.processed', data: { transaction_reference: r.reference, amount: 50000 } })).status).toBe(200);
  });

  it('refund.failed finalises the claim as failed', async () => {
    const r = await claimedRefund(50000, NOW);
    onRefunds(r.reference, () => [{ id: 9, amount: 50000, status: 'failed', createdAt: NOW.toISOString() }]);
    expect((await webhook({ event: 'refund.failed', data: { transaction_reference: r.reference, amount: 50000 } })).status).toBe(200);
    expect((await refundRow(r.refundRef)).status).toBe('failed');
  });

  it('refund.failed after a recorded success puts refund_payable back once; the refunds job then retries', async () => {
    const r = await claimedRefund(50000, NOW);
    let status = 'processed';
    onRefunds(r.reference, () => [{ id: 3018284, amount: 50000, status, createdAt: new Date(NOW.getTime() + 5000).toISOString() }]);
    await webhook({ event: 'refund.processed', data: { transaction_reference: r.reference, amount: 50000, id: 3018284 } });
    expect((await refundRow(r.refundRef)).status).toBe('succeeded');
    expect(await owed(r.paymentId)).toBe(0);

    status = 'failed';
    const failed = { event: 'refund.failed', data: { status: 'failed', transaction_reference: r.reference, amount: 50000, id: 3018284 } };
    const res = await Promise.all([webhook(failed), webhook(failed)]);
    expect(res.map((x) => x.status)).toEqual([200, 200]);
    expect((await webhook(failed)).status).toBe(200);
    expect((await refundRow(r.refundRef)).status).toBe('failed');
    expect(await owed(r.paymentId)).toBe(50000);
    const { data: rows } = await db.from('ledger_entries').select('txn_id, debit_kobo, credit_kobo').eq('payment_id', r.paymentId);
    expect(new Set(rows!.map((x) => x.txn_id)).size).toBe(3); // owed, refunded, one reversal
    expect(rows!.reduce((a, x) => a + Number(x.debit_kobo), 0)).toBe(rows!.reduce((a, x) => a + Number(x.credit_kobo), 0));

    // The refunds job retries it (an hour after the original claim), with a new refundRef.
    const later = new Date(NOW.getTime() + 61 * 60_000);
    const { data: due } = await db.rpc('due_refunds', { p_now: later.toISOString() });
    expect(due as string[]).toContain(r.paymentId);
    on('POST', '/refund', () => ok({ id: 3019000, status: 'pending', amount: 50000 }));
    expect(await refundPayment(deps, r.paymentId, later)).toBe(50000);
    expect(await owed(r.paymentId)).toBe(0);
    const { data: all } = await db.from('refunds').select('status, attempts').eq('payment_id', r.paymentId).order('created_at');
    expect(all).toEqual([{ status: 'failed', attempts: 1 }, { status: 'succeeded', attempts: 1 }]);
  });

  it('refund.failed for a succeeded refund is matched by its Paystack id even with a same-amount pending claim', async () => {
    const r = await claimedRefund(50000, NOW);
    let status = 'processed';
    onRefunds(r.reference, () => [{ id: 3018284, amount: 50000, status, createdAt: new Date(NOW.getTime() + 5000).toISOString() }]);
    await webhook({ event: 'refund.processed', data: { transaction_reference: r.reference, amount: 50000, id: 3018284 } });
    expect((await refundRow(r.refundRef)).status).toBe('succeeded');
    // More is owed on the same payment, and a new claim of the same amount is pending.
    const txn = randomUUID();
    await db.from('ledger_entries').insert([
      { txn_id: txn, account: 'paystack_cash', payment_id: r.paymentId, debit_kobo: 50000, credit_kobo: 0 },
      { txn_id: txn, account: 'refund_payable', payment_id: r.paymentId, credit_kobo: 50000, debit_kobo: 0 },
    ]);
    const second = `rf_${randomUUID()}`;
    const later = new Date(NOW.getTime() + 2 * 3600_000);
    const { error } = await db.rpc('start_refund', { p_payment: r.paymentId, p_refund_ref: second, p_now: later.toISOString() });
    if (error) throw error;
    expect((await refundRow(second)).status).toBe('pending');

    // Paystack failed the first refund, and a later same-amount refund on the same transaction is already in flight
    // (processing) or done (processed): the confirmation must look at our refund (id 3018284), not the newer ones.
    status = 'failed';
    routes.length = 0;
    onRefunds(r.reference, () => [
      { id: 3018284, amount: 50000, status: 'failed', createdAt: new Date(NOW.getTime() + 5000).toISOString() },
      { id: 3019000, amount: 50000, status: 'processing', createdAt: new Date(later.getTime() + 5000).toISOString() },
      { id: 3019001, amount: 50000, status: 'processed', createdAt: new Date(later.getTime() + 9000).toISOString() },
    ]);
    const failed = { event: 'refund.failed', data: { transaction_reference: r.reference, amount: 50000, id: 3018284 } };
    const res = await Promise.all([webhook(failed), webhook(failed)]);
    expect(res.map((x) => x.status)).toEqual([200, 200]);
    expect((await webhook(failed)).status).toBe(200);
    expect((await refundRow(r.refundRef)).status).toBe('failed');
    expect((await refundRow(second)).status).toBe('pending');
    expect(await owed(r.paymentId)).toBe(100000);
    const { data: rows } = await db.from('ledger_entries').select('txn_id, debit_kobo, credit_kobo').eq('payment_id', r.paymentId);
    // owed, refunded, owed again, one reversal
    expect(new Set(rows!.map((x) => x.txn_id)).size).toBe(4);
    expect(rows!.reduce((a, x) => a + Number(x.debit_kobo), 0)).toBe(rows!.reduce((a, x) => a + Number(x.credit_kobo), 0));
  });

  it('refund.failed with two same-amount succeeded refunds and no Paystack id is ambiguous: logged, nothing reversed', async () => {
    const r = await claimedRefund(50000, NOW);
    await db.from('refunds').update({ status: 'succeeded' }).eq('refund_ref', r.refundRef);
    await db.from('refunds').insert({ payment_id: r.paymentId, amount_kobo: 50000, refund_ref: `rf_${randomUUID()}`, status: 'succeeded', created_at: NOW.toISOString() });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await webhook({ event: 'refund.failed', data: { transaction_reference: r.reference, amount: 50000 } })).status).toBe(200);
    const { data } = await db.from('refunds').select('status').eq('payment_id', r.paymentId);
    expect(data!.map((x) => x.status)).toEqual(['succeeded', 'succeeded']);
    expect(err.mock.calls.flat().join(' ')).toMatch(/ambiguous/);
    expect(hits).toEqual([]);
  });

  it('a refund event whose amount does not match the pending claim is ambiguous: nothing changes, no Paystack call', async () => {
    const r = await claimedRefund(50000, NOW);
    expect((await webhook({ event: 'refund.processed', data: { transaction_reference: r.reference, amount: 20000 } })).status).toBe(200);
    expect((await refundRow(r.refundRef)).status).toBe('pending');
    expect(hits).toEqual([]);
  });

  it('a refund still processing on Paystack leaves the claim pending', async () => {
    const r = await claimedRefund(50000, NOW);
    onRefunds(r.reference, () => [{ id: 9, amount: 50000, status: 'processing', createdAt: NOW.toISOString() }]);
    expect((await webhook({ event: 'refund.processed', data: { transaction_reference: r.reference, amount: 50000 } })).status).toBe(200);
    expect((await refundRow(r.refundRef)).status).toBe('pending');
  });

  it('unknown events and malformed JSON are 200', async () => {
    expect((await webhook({ event: 'subscription.create', data: {} })).status).toBe(200);
    expect((await webhook('not json')).status).toBe(200);
    expect(hits).toEqual([]);
  });
});

describe('unknown provider outcomes keep the claim pending', () => {
  it('a Paystack 500 on refund leaves the refund claim pending for the lookup re-drive', async () => {
    const r = await claimedRefund(50000, NOW);
    // Release the claim made by the helper so refundPayment can claim it itself.
    await db.from('refunds').delete().eq('refund_ref', r.refundRef);
    on('POST', '/refund', () => json({ status: false }, 500));
    expect(await refundPayment(deps, r.paymentId, NOW)).toBe(0);
    const { data } = await db.from('refunds').select('status').eq('payment_id', r.paymentId);
    expect(data).toEqual([{ status: 'pending' }]);
  });

  it('a refund Paystack holds (needs-attention) stays pending with its Paystack id; the re-drive reads GET /refund/:id', async () => {
    const r = await claimedRefund(50000, NOW);
    await db.from('refunds').delete().eq('refund_ref', r.refundRef);
    let sent = 0;
    on('POST', '/refund', (_u, init) => {
      if (JSON.parse(String(init.body)).transaction === r.reference) sent++;
      return ok({ id: 3020001, status: 'needs-attention', amount: 50000 });
    });
    expect(await refundPayment(deps, r.paymentId, NOW)).toBe(0);
    expect(sent).toBe(1);
    const { data: rows } = await db.from('refunds').select('refund_ref, status, provider_ref, attempts').eq('payment_id', r.paymentId);
    expect(rows).toEqual([expect.objectContaining({ status: 'pending', provider_ref: '3020001', attempts: 0 })]);

    let status = 'needs-attention';
    onRefunds(r.reference, () => [{ id: 3020001, amount: 50000, status, createdAt: NOW.toISOString() }]);
    hits = [];
    await refundsJob.run(deps, new Date(NOW.getTime() + 11 * 60_000));
    expect(hits).toContain('GET /refund/3020001');
    expect(hits).not.toContain('GET /refund'); // no list search
    expect(sent).toBe(1); // never re-sent
    expect(await refundRow(rows![0].refund_ref)).toEqual({ status: 'pending', provider_ref: '3020001' });

    status = 'processed';
    await refundsJob.run(deps, new Date(NOW.getTime() + 22 * 60_000));
    expect(await refundRow(rows![0].refund_ref)).toEqual({ status: 'succeeded', provider_ref: '3020001' });
    expect(await owed(r.paymentId)).toBe(0);
  });

  it('a Paystack timeout on transfer leaves the payout pending with its money in transit', async () => {
    const driver = await makeUser({ driver: true });
    const txn = randomUUID();
    await db.from('ledger_entries').insert([
      { txn_id: txn, account: 'driver_available', driver_id: driver, credit_kobo: 150000, debit_kobo: 0 },
      { txn_id: txn, account: 'platform_fees', debit_kobo: 150000, credit_kobo: 0 },
    ]);
    on('POST', '/transferrecipient', () => ok({ recipient_code: 'RCP_t', type: 'nuban' }));
    routes.push((url) => (url.pathname === '/transfer' ? Promise.reject(new DOMException('timed out', 'TimeoutError')) : undefined));
    const out = await payoutDriver(deps, driver, 100000);
    expect(out.ok).toBe(false);
    const { data } = await db.from('payouts').select('status').eq('driver_id', driver);
    expect(data).toEqual([{ status: 'pending' }]);
    expect(await balance(driver, 'transfers_in_transit')).toBe(150000);
  });
});

describe('recipient code cache', () => {
  it('stores the code on the matching bank account and clears it when the bank details change', async () => {
    const driver = await makeUser({ driver: true });
    const { data: app } = await db.from('driver_applications').select('bank_code, bank_account_number').eq('user_id', driver).single();
    const cache = dbRecipientCache(db);
    expect(await cache.get(app!.bank_code!, app!.bank_account_number!)).toBeNull();
    await cache.set(app!.bank_code!, app!.bank_account_number!, 'RCP_cached1');
    expect(await cache.get(app!.bank_code!, app!.bank_account_number!)).toBe('RCP_cached1');
    // Another account number is never given this code.
    expect(await cache.get(app!.bank_code!, '0000000000')).toBeNull();
    await db.from('driver_applications').update({ bank_account_number: '0234567890' }).eq('user_id', driver);
    const { data: after } = await db.from('driver_applications').select('paystack_recipient_code').eq('user_id', driver).single();
    expect(after!.paystack_recipient_code).toBeNull();
  });

  it('a payout creates the recipient once and reuses the cached code next time', async () => {
    const driver = await makeUser({ driver: true });
    const credit = async () => {
      const txn = randomUUID();
      await db.from('ledger_entries').insert([
        { txn_id: txn, account: 'driver_available', driver_id: driver, credit_kobo: 150000, debit_kobo: 0 },
        { txn_id: txn, account: 'platform_fees', debit_kobo: 150000, credit_kobo: 0 },
      ]);
    };
    on('POST', '/transferrecipient', () => ok({ recipient_code: 'RCP_once', type: 'nuban' }));
    on('POST', '/transfer', (_u, init) => {
      expect(JSON.parse(String(init.body)).recipient).toBe('RCP_once');
      return ok({ status: 'success', transfer_code: 'TRF_1' });
    });
    await credit();
    expect(await payoutDriver(deps, driver, 100000)).toEqual({ ok: true });
    await credit();
    expect(await payoutDriver(deps, driver, 100000)).toEqual({ ok: true });
    expect(hits).toEqual(['POST /transferrecipient', 'POST /transfer', 'POST /transfer']);
  });
});

describe('bouncing payouts (2 reversals in 7 days)', () => {
  const BANK_MSG = "We couldn't pay into your bank account. Please check your bank details in your profile.";
  const blocked = async (driver: string) =>
    (await db.rpc('payout_bounce_blocked', { p_driver: driver, p_now: NOW.toISOString() })).data;
  const dueDrivers = async () =>
    ((await db.rpc('due_payouts', { p_now: NOW.toISOString() })).data as Array<{ driver_id: string }>).map((d) => d.driver_id);

  it('the 2nd reversal blocks auto re-pay, tells the driver once, shows in Needs attention; an admin retry resumes payouts', async () => {
    const p = await pendingPayout(150000);
    // Paystack accepts every transfer, then reverses it.
    let status = 'success';
    on('GET', /^\/transfer\/verify\//, () => ok({ status, transfer_code: 'TRF_x' }));
    on('POST', '/transferrecipient', () => ok({ recipient_code: 'RCP_b', type: 'nuban' }));
    const sent: string[] = [];
    on('POST', '/transfer', (_u, init) => {
      sent.push(JSON.parse(String(init.body)).reference);
      return ok({ status: 'success', transfer_code: 'TRF_n' });
    });
    const bounce = async (ref: string) => {
      status = 'success';
      await webhook({ event: 'transfer.success', data: { reference: ref } });
      status = 'reversed';
      expect((await webhook({ event: 'transfer.reversed', data: { reference: ref } })).status).toBe(200);
    };

    await bounce(p.transferRef);
    expect(await blocked(p.driver)).toBe(false);
    expect(await dueDrivers()).toContain(p.driver);
    expect(await payoutDriver(deps, p.driver, 100000)).toEqual({ ok: true });
    await bounce(sent[0]);

    expect(await blocked(p.driver)).toBe(true);
    expect(await dueDrivers()).not.toContain(p.driver);
    expect(await balance(p.driver, 'driver_available')).toBe(150000);
    const { data: notes } = await db.from('notifications').select('body').eq('user_id', p.driver).eq('kind', 'payout_failed').order('created_at');
    expect(notes!.map((n) => n.body)).toEqual([
      `Your payout of ${formatNaira(150000)} couldn't be completed. It's back in your balance.`,
      BANK_MSG,
    ]);
    const items = await listNeedsAttention(db, 100, NOW);
    expect(items).toContainEqual(expect.objectContaining({ kind: 'payout_bounce', driverId: p.driver, amountKobo: 150000 }));

    // The admin Retry clears the block and pays now; payouts resume.
    expect(await retryPayout(deps, p.driver)).toEqual({ ok: true });
    expect(sent).toHaveLength(2);
    expect(await blocked(p.driver)).toBe(false);
    expect(await balance(p.driver, 'driver_available')).toBe(0);
    expect((await listNeedsAttention(db, 100, NOW)).some((i) => i.kind === 'payout_bounce' && i.driverId === p.driver)).toBe(false);
  });

  it('changing the bank details clears the block; reversals older than 7 days do not count', async () => {
    const driver = await makeUser({ driver: true });
    const { data: app } = await db.from('driver_applications').select('bank_code, bank_account_number, bank_account_name').eq('user_id', driver).single();
    const reversed = (at: Date) => ({
      driver_id: driver, amount_kobo: 1000, transfer_ref: `tr_${randomUUID()}`, status: 'reversed', created_at: at.toISOString(),
      completed_at: at.toISOString(), ...app!,
    });
    await db.from('payouts').insert([reversed(new Date(NOW.getTime() - 8 * 86_400_000)), reversed(new Date(NOW.getTime() - 3600_000))]);
    expect(await blocked(driver)).toBe(false);
    await db.from('payouts').insert(reversed(new Date(NOW.getTime() - 60_000)));
    expect(await blocked(driver)).toBe(true);
    await db.from('driver_applications').update({ bank_account_number: '0234567890' }).eq('user_id', driver);
    expect(await blocked(driver)).toBe(false);
    // These bare rows have no ledger postings, so the user would be deleted rather than anonymised: remove them.
    await db.from('payouts').delete().eq('driver_id', driver);
  });
});
