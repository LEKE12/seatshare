import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking, type BookingPeriod } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { lagosDate } from '@/lib/time/lagos';
import { signWebhook } from '@/features/booking/payments/signature';
import { POST as webhookPost } from '@/app/api/payments/webhook/route';
import type { PaymentProvider } from '@/features/booking/payments/provider';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const maps = new FakeMapsProvider();
const NOW = new Date('2026-12-02T09:00:00Z');
const MIN = 60_000;
const payments = new FakePaymentProvider(db);
const depsAt = (now: Date) => ({ db, payments, now: () => now });

async function makeUser(opts: { gender?: 'male' | 'female'; driver?: boolean; verified?: boolean } = {}): Promise<string> {
  const { gender = 'female', driver = false, verified = true } = opts;
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db.from('profiles').update({
    first_name: 'Tunde', last_name: 'Bakare', date_of_birth: '1990-01-01', gender,
    verification_status: verified ? 'verified' : 'unverified',
  }).eq('id', data.user.id);
  if (e) throw e;
  if (driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `T${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

const oneOff: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: true, hasAc: true, quietRide: false,
};

async function post(driver: string, input: NewTripInput = oneOff, now: Date = NOW): Promise<string> {
  const r = await postTrip({ db, maps, now: () => now }, driver, input);
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
async function instances(tripId: string) {
  const { data } = await db.from('trip_instances').select('id, departure_at').eq('trip_id', tripId).order('departure_at');
  return data!;
}
const req = (instanceId: string, period: BookingPeriod = 'day', pickupPosition = 0) => ({ instanceId, pickupPosition, dropoffPosition: 2, period });
async function quote(p: string, instanceId: string, period: BookingPeriod = 'day', now = NOW) {
  const r = await quoteBooking({ db, now: () => now }, p, req(instanceId, period));
  if (!r.ok) throw new Error(r.message);
  return r.quote;
}
async function book(p: string, instanceId: string, period: BookingPeriod = 'day', now = NOW, pickupPosition = 0) {
  const r = await quoteBooking({ db, now: () => now }, p, req(instanceId, period, pickupPosition));
  if (!r.ok) return r;
  return startBooking(depsAt(now), p, { ...req(instanceId, period, pickupPosition), expectedTotalKobo: r.quote.totalKobo });
}
async function bookings(instanceId: string) {
  const { data } = await db.from('bookings').select('*').eq('trip_instance_id', instanceId);
  return data!;
}

const one = { ...oneOff, seatsOffered: 1 };
const SECRET = process.env.PAYMENT_SECRET_KEY!;
const confirmAt = (ref: string, now: Date) => confirmPayment({ db, payments, now: () => now }, ref);
async function charge(reference: string, status: 'success' | 'failed', amount?: number) {
  const { data: pay } = await db.from('payments').select('amount_kobo').eq('reference', reference).single();
  const { error } = await db.from('fake_payment_charges').insert({ reference, status, amount_kobo: amount ?? pay!.amount_kobo });
  if (error) throw error;
}
async function setup(tripInput: NewTripInput = oneOff, now: Date = NOW) {
  const driver = await makeUser({ driver: true });
  const [inst] = await instances(await post(driver, tripInput, now));
  return { driver, inst };
}
async function holdRef(p: string, instanceId: string, now = NOW): Promise<string> {
  const r = await book(p, instanceId, 'day', now);
  if (!r.ok) throw new Error(r.message);
  return (r as { reference: string }).reference;
}
async function payment(reference: string) {
  const { data } = await db.from('payments').select('*').eq('reference', reference).single();
  return data!;
}
async function ledger(paymentId: string) {
  const { data } = await db.from('ledger_entries').select('*').eq('payment_id', paymentId);
  return data!;
}
const sum = (rows: Array<{ debit_kobo: number; credit_kobo: number }>, k: 'debit_kobo' | 'credit_kobo') => rows.reduce((a, r) => a + Number(r[k]), 0);

afterEach(async () => {
  for (const id of created.splice(0)) {
    await deleteUserAndData(db, id, new FakeNotifier(db));
  }
});

describe('confirmPayment', () => {
  it('confirms a paid hold and posts a balanced ledger txn', async () => {
    const { driver, inst } = await setup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id);
    await charge(ref, 'success');
    expect(await confirmAt(ref, new Date(NOW.getTime() + 2 * MIN))).toEqual({ status: 'confirmed' });
    const pay = await payment(ref);
    expect(pay.status).toBe('success');
    expect(pay.paid_at).not.toBeNull();
    const [b] = await bookings(inst.id);
    expect(b.status).toBe('confirmed');
    const rows = await ledger(pay.id);
    expect(new Set(rows.map((r) => r.txn_id)).size).toBe(1);
    const cash = rows.filter((r) => r.account === 'paystack_cash');
    expect(cash).toHaveLength(1);
    expect(Number(cash[0].debit_kobo)).toBe(Number(pay.amount_kobo));
    const dp = rows.filter((r) => r.account === 'driver_payable');
    expect(sum(dp, 'credit_kobo')).toBe(Number(b.seat_price_kobo));
    expect(dp[0].driver_id).toBe(driver);
    expect(sum(rows.filter((r) => r.account === 'platform_fees'), 'credit_kobo')).toBe(Number(b.booking_fee_kobo));
    expect(sum(rows, 'debit_kobo')).toBe(sum(rows, 'credit_kobo'));
  });

  it('is idempotent, sequentially and in parallel: one confirmed, one ledger txn', async () => {
    const { inst } = await setup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id);
    await charge(ref, 'success');
    const out = await Promise.all([1, 2, 3].map(() => confirmAt(ref, NOW)));
    expect(out.filter((o) => o.status === 'confirmed')).toHaveLength(1);
    expect(out.filter((o) => o.status === 'already_processed')).toHaveLength(2);
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'already_processed' });
    const rows = await ledger((await payment(ref)).id);
    expect(new Set(rows.map((r) => r.txn_id)).size).toBe(1);
    expect(rows).toHaveLength(3);
  });

  it('late payment and the seat is gone: refund_due with refund_payable credit', async () => {
    const { inst } = await setup(one);
    const a = await makeUser();
    const b = await makeUser();
    const refA = await holdRef(a, inst.id);
    const refB = await holdRef(b, inst.id, new Date(NOW.getTime() + 16 * MIN));
    await charge(refA, 'success');
    expect(await confirmAt(refA, new Date(NOW.getTime() + 17 * MIN))).toEqual({ status: 'refund_due' });
    const rows = await bookings(inst.id);
    expect(rows.find((r) => r.passenger_id === a)!.status).toBe('refund_due');
    expect(rows.find((r) => r.passenger_id === b)!.status).toBe('pending_payment');
    const pay = await payment(refA);
    const led = await ledger(pay.id);
    expect(sum(led.filter((r) => r.account === 'refund_payable'), 'credit_kobo')).toBe(Number(pay.amount_kobo));
    expect(led.some((r) => r.account === 'driver_payable' || r.account === 'platform_fees')).toBe(false);
    expect(sum(led, 'debit_kobo')).toBe(sum(led, 'credit_kobo'));
    expect((await payment(refB)).status).toBe('initialized');
  });

  it('late payment but a seat is still free: confirmed', async () => {
    const { inst } = await setup(one);
    const a = await makeUser();
    const ref = await holdRef(a, inst.id);
    await charge(ref, 'success');
    expect(await confirmAt(ref, new Date(NOW.getTime() + 20 * MIN))).toEqual({ status: 'confirmed' });
    expect((await bookings(inst.id))[0].status).toBe('confirmed');
  });

  it('a lapsed hold flipped to expired by a re-hold, paid late: refund_due, re-hold untouched', async () => {
    const { inst } = await setup();
    const a = await makeUser();
    const p1 = await holdRef(a, inst.id);
    const later = new Date(NOW.getTime() + 20 * MIN);
    const p2 = await holdRef(a, inst.id, later);
    expect((await bookings(inst.id)).find((r) => r.status === 'expired')).toBeTruthy();
    await charge(p1, 'success');
    expect(await confirmAt(p1, new Date(later.getTime() + MIN))).toEqual({ status: 'refund_due' });
    const rows = await bookings(inst.id);
    expect(rows.filter((r) => r.status === 'refund_due')).toHaveLength(1);
    expect(rows.filter((r) => r.status === 'pending_payment')).toHaveLength(1);
    const pay1 = await payment(p1);
    expect(sum((await ledger(pay1.id)).filter((r) => r.account === 'refund_payable'), 'credit_kobo')).toBe(Number(pay1.amount_kobo));
    expect((await payment(p2)).status).toBe('initialized');
  });

  it('a lapsed hold flipped to expired is confirmed when nothing else is live', async () => {
    const { inst } = await setup();
    const a = await makeUser();
    const p1 = await holdRef(a, inst.id);
    const later = new Date(NOW.getTime() + 20 * MIN);
    const p2 = await holdRef(a, inst.id, later);
    // P2 fails first, releasing the re-hold; P1 is then paid late and can still take a free seat.
    await charge(p2, 'failed');
    expect(await confirmAt(p2, later)).toEqual({ status: 'failed' });
    await charge(p1, 'success');
    expect(await confirmAt(p1, new Date(later.getTime() + MIN))).toEqual({ status: 'confirmed' });
  });

  it('amount mismatch fails the payment and its bookings', async () => {
    const { inst } = await setup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id);
    await charge(ref, 'success', 100);
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'failed' });
    const pay = await payment(ref);
    expect(pay).toMatchObject({ status: 'failed', failure_reason: 'amount_mismatch' });
    expect((await bookings(inst.id))[0].status).toBe('payment_failed');
    const led = await ledger(pay.id);
    expect(led).toHaveLength(2);
    expect(led.find((r) => r.account === 'paystack_cash')).toMatchObject({ debit_kobo: 100, booking_id: null });
    expect(led.find((r) => r.account === 'refund_payable')).toMatchObject({ credit_kobo: 100, booking_id: null });
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'already_processed' });
    expect(await ledger(pay.id)).toHaveLength(2);
  });

  it('a payment failed earlier and then reported paid is recorded once as refundable', async () => {
    const { inst } = await setup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id);
    const { error } = await db.rpc('mark_payment_failed', { p_reference: ref });
    expect(error).toBeNull();
    await charge(ref, 'success');
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'refund_due' });
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'already_processed' });
    const pay = await payment(ref);
    const led = await ledger(pay.id);
    expect(led).toHaveLength(2);
    expect(new Set(led.map((r) => r.txn_id)).size).toBe(1);
    expect(sum(led.filter((r) => r.account === 'refund_payable'), 'credit_kobo')).toBe(Number(pay.amount_kobo));
    expect(sum(led, 'debit_kobo')).toBe(sum(led, 'credit_kobo'));
    expect((await bookings(inst.id))[0].status).toBe('payment_failed');
  });

  it('a failed charge fails the payment and releases the seat', async () => {
    const { inst } = await setup(one);
    const a = await makeUser();
    const b = await makeUser();
    const ref = await holdRef(a, inst.id);
    await charge(ref, 'failed');
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'failed' });
    expect((await payment(ref)).status).toBe('failed');
    expect((await bookings(inst.id))[0].status).toBe('payment_failed');
    expect((await book(b, inst.id)).ok).toBe(true);
  });

  it('pending (no charge yet) changes nothing', async () => {
    const { inst } = await setup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id);
    expect(await confirmAt(ref, NOW)).toEqual({ status: 'pending' });
    expect((await payment(ref)).status).toBe('initialized');
    expect((await bookings(inst.id))[0].status).toBe('pending_payment');
    expect(await confirmAt('ss_does_not_exist', NOW)).toEqual({ status: 'pending' });
  });

  it('releases the hold when the provider cannot start the charge', async () => {
    const { inst } = await setup(one);
    const a = await makeUser();
    const q = await quote(a, inst.id);
    const broken: PaymentProvider = {
      name: 'fake',
      initializeCharge: async () => { throw new Error('boom'); },
      verifyCharge: async () => ({ status: 'not_found' }),
      refund: async () => ({ status: 'failed' }),
      transfer: async () => ({ status: 'failed' }),
      lookupRefund: async () => ({ status: 'not_found' }),
      lookupTransfer: async () => ({ status: 'not_found' }),
    };
    const r = await startBooking({ db, payments: broken, now: () => NOW }, a, { ...req(inst.id), expectedTotalKobo: q.totalKobo });
    expect(r).toEqual({ ok: false, message: 'Something went wrong, please try again.' });
    const [b] = await bookings(inst.id);
    expect(b.status).toBe('payment_failed');
    const { data: pay } = await db.from('payments').select('status').eq('id', b.payment_id).single();
    expect(pay!.status).toBe('failed');
    expect((await book(await makeUser(), inst.id)).ok).toBe(true);
  });
});

// The route uses the real clock, so these tests post their trip relative to it.
const realSetup = () => {
  const now = new Date();
  const date = lagosDate(new Date(now.getTime() + 2 * 86_400_000));
  return setup({ ...oneOff, oneOffDate: date }, now);
};

describe('webhook route', () => {
  const call = (body: string, signature: string | null) =>
    webhookPost(new Request('http://localhost:3000/api/payments/webhook', {
      method: 'POST', body, headers: signature ? { 'x-paystack-signature': signature } : {},
    }));
  const payload = (event: string, reference: string, amount = 0) =>
    JSON.stringify({ event, data: { reference, amount, status: event === 'charge.success' ? 'success' : 'failed' } });

  it('a valid signature confirms the booking (truth from the provider, not the body)', async () => {
    const { inst } = await realSetup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id, new Date());
    await charge(ref, 'success');
    const body = payload('charge.success', ref, 1);
    const res = await call(body, signWebhook(body, SECRET));
    expect(res.status).toBe(200);
    expect((await bookings(inst.id))[0].status).toBe('confirmed');
  });

  it('a bad or missing signature is 401 and changes nothing', async () => {
    const { inst } = await realSetup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id, new Date());
    await charge(ref, 'success');
    const body = payload('charge.success', ref);
    expect((await call(body, signWebhook(body, 'wrong-secret-wrong-secret'))).status).toBe(401);
    expect((await call(body, null)).status).toBe(401);
    expect((await bookings(inst.id))[0].status).toBe('pending_payment');
    expect((await payment(ref)).status).toBe('initialized');
  });

  it('unknown events, unknown references and malformed JSON with a valid signature are 200', async () => {
    for (const body of [payload('transfer.success', 'x'), payload('charge.success', 'ss_unknown'), 'not json', '{"event":"charge.success"}']) {
      expect((await call(body, signWebhook(body, SECRET))).status).toBe(200);
    }
  });
});
