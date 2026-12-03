import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking, type BookingPeriod } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { cancelBookingAsPassenger } from '@/features/cancel/cancel';
import { decideRequest } from '@/features/requests/requests';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const maps = new FakeMapsProvider();
const NOW = new Date('2026-12-02T09:00:00Z');
const users: string[] = [];
const companies: string[] = [];

/** Counts provider calls so a ₦0 booking can prove it never reached the provider. */
class CountingProvider extends FakePaymentProvider {
  charges = 0;
  async initializeCharge(input: { reference: string }) {
    this.charges += 1;
    return super.initializeCharge(input);
  }
}

async function makeUser(opts: { driver?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id).throwOnError();
  if (opts.driver) {
    await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `S${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
    }).throwOnError();
  }
  return data.user.id;
}

type Rule = Partial<Database['public']['Tables']['company_subsidy_rules']['Insert']>;
async function makeCompany(billing: 'invoice' | 'prepaid', rule: Rule): Promise<string> {
  const { data } = await db.from('companies').insert({ name: 'Acme Ltd', billing_mode: billing, monthly_fee_kobo: 0 })
    .select('id').single().throwOnError();
  companies.push(data!.id);
  await db.from('company_subsidy_rules').insert({ company_id: data!.id, kind: 'none', ...rule }).throwOnError();
  return data!.id;
}
const join = (company: string, user: string) =>
  db.from('company_members').insert({ company_id: company, user_id: user, role: 'staff', joined_via: 'admin' }).throwOnError();

/** A balanced top-up: cash in, company_prepaid credited (Task 6 does this through a real company payment). */
async function seedPrepaid(company: string, payer: string, kobo: number): Promise<void> {
  const { data: pay } = await db.from('payments').insert({
    reference: `topup_${randomInt(1e9)}`, passenger_id: payer, amount_kobo: kobo, provider: 'fake', status: 'success',
  }).select('id').single().throwOnError();
  const txn = crypto.randomUUID();
  await db.from('ledger_entries').insert([
    { txn_id: txn, account: 'paystack_cash', payment_id: pay!.id, company_id: null, debit_kobo: kobo, credit_kobo: 0 },
    { txn_id: txn, account: 'company_prepaid', payment_id: pay!.id, company_id: company, debit_kobo: 0, credit_kobo: kobo },
  ]).throwOnError();
}

const oneOff: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: false, hasAc: true, quietRide: false, visibility: 'group',
};
const weekly: NewTripInput = { ...oneOff, kind: 'repeating', oneOffDate: undefined, daysOfWeek: [1, 2, 3, 4, 5], startDate: '2026-12-03', endDate: null };

async function post(driver: string, input: Partial<NewTripInput> = {}): Promise<string> {
  const r = await postTrip({ db, maps, now: () => NOW }, driver, { ...oneOff, ...input });
  if (!r.ok) throw new Error(r.message);
  const { data } = await db.from('trip_instances').select('id').eq('trip_id', r.tripId).order('departure_at').limit(1).single();
  return data!.id;
}
/** A company with a member driver and a member passenger, and a group trip by that driver. */
async function scene(billing: 'invoice' | 'prepaid', rule: Rule, trip: Partial<NewTripInput> = {}) {
  const company = await makeCompany(billing, rule);
  const driver = await makeUser({ driver: true });
  const ada = await makeUser();
  await join(company, driver);
  await join(company, ada);
  return { company, driver, ada, inst: await post(driver, trip) };
}
const req = (instanceId: string, period: BookingPeriod = 'day') => ({ instanceId, pickupPosition: 0, dropoffPosition: 2, period });
async function quote(passenger: string, inst: string, period: BookingPeriod = 'day', now = NOW) {
  const r = await quoteBooking({ db, now: () => now }, passenger, req(inst, period));
  if (!r.ok) throw new Error(r.message);
  return r.quote;
}
async function book(passenger: string, inst: string, period: BookingPeriod = 'day', payments = new CountingProvider(db), now = NOW) {
  const q = await quote(passenger, inst, period, now);
  return startBooking({ db, payments, now: () => now }, passenger, { ...req(inst, period), expectedTotalKobo: q.totalKobo });
}
async function pay(reference: string, now = NOW) {
  const { data: p } = await db.from('payments').select('amount_kobo').eq('reference', reference).single();
  await db.from('fake_payment_charges').insert({ reference, status: 'success', amount_kobo: p!.amount_kobo }).throwOnError();
  return confirmPayment({ db, payments: new FakePaymentProvider(db), now: () => now }, reference);
}
async function bookingOf(passenger: string, inst: string) {
  const { data } = await db.from('bookings').select('*').eq('passenger_id', passenger).eq('trip_instance_id', inst).single();
  return data!;
}
async function paymentOf(reference: string) {
  const { data } = await db.from('payments').select('*').eq('reference', reference).single();
  return data!;
}
async function balance(account: string, filter: { booking_id?: string; company_id?: string }) {
  let q = db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('account', account);
  if (filter.booking_id) q = q.eq('booking_id', filter.booking_id);
  if (filter.company_id) q = q.eq('company_id', filter.company_id);
  const { data } = await q;
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}
/** Every ledger transaction touching this payment balances. */
async function expectBalanced(paymentId: string) {
  const { data: rows } = await db.from('ledger_entries').select('txn_id').eq('payment_id', paymentId);
  const txns = [...new Set((rows ?? []).map((r) => r.txn_id))];
  const { data: all } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').in('txn_id', txns.length ? txns : ['00000000-0000-0000-0000-000000000000']);
  const d = (all ?? []).reduce((a, r) => a + Number(r.debit_kobo), 0);
  const c = (all ?? []).reduce((a, r) => a + Number(r.credit_kobo), 0);
  expect(d).toBe(c);
}

afterAll(async () => {
  for (const id of companies) await db.from('company_members').delete().eq('company_id', id);
  for (const id of users.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
  for (const id of companies.splice(0)) {
    await db.from('company_subsidy_rules').delete().eq('company_id', id);
    await db.from('companies').delete().eq('id', id);
  }
});

describe('percent subsidy, invoice company', () => {
  it('charges seat − subsidy, stores the subsidy and credits the driver what the passenger paid', async () => {
    const { company, ada, inst } = await scene('invoice', { kind: 'percent', percent: 50 });
    const q = await quote(ada, inst);
    expect(q.lines[0]).toMatchObject({ seatPriceKobo: 65000, bookingFeeKobo: 0, subsidyKobo: 32500, payKobo: 32500 });
    expect(q.totalKobo).toBe(32500);
    expect(q.subsidyKobo).toBe(32500);
    expect(q.companyName).toBe('Acme Ltd');
    expect(q.note).toBeNull();

    const r = await book(ada, inst);
    if (!r.ok) throw new Error(r.message);
    const p = await paymentOf(r.reference);
    expect(Number(p.amount_kobo)).toBe(32500);
    const b = await bookingOf(ada, inst);
    expect(Number(b.booking_fee_kobo)).toBe(0);
    expect(Number(b.subsidy_kobo)).toBe(32500);
    expect(b.company_id).toBe(company);

    expect((await pay(r.reference)).status).toBe('confirmed');
    expect(await balance('driver_payable', { booking_id: b.id })).toBe(32500);
    await expectBalanced(p.id);
  });

  it('refunds half of what the passenger paid on a half-tier cancel and keeps the subsidy on the row', async () => {
    const { ada, inst } = await scene('invoice', { kind: 'percent', percent: 50 });
    const r = await book(ada, inst);
    if (!r.ok) throw new Error(r.message);
    await pay(r.reference);
    const b = await bookingOf(ada, inst);
    const late = new Date('2026-12-03T03:00:00Z'); // 2h45m before the 05:45Z departure: half tier
    const c = await cancelBookingAsPassenger({ db, now: () => late }, ada, b.id);
    expect(c).toEqual({ ok: true, refundKobo: 16250 });
    expect(await balance('refund_payable', { booking_id: b.id })).toBe(16250);
    expect(await balance('driver_payable', { booking_id: b.id })).toBe(16250);
    expect(Number((await bookingOf(ada, inst)).subsidy_kobo)).toBe(32500);
    await expectBalanced(b.payment_id);
  });
});

describe('prepaid company', () => {
  it('with no balance: no subsidy, the passenger is told, and pays the seat', async () => {
    const { ada, inst } = await scene('prepaid', { kind: 'fixed', amount_kobo: 30000 });
    const q = await quote(ada, inst);
    expect(q.lines[0]).toMatchObject({ subsidyKobo: 0, payKobo: 65000 });
    expect(q.note).toBe("Your company's ride balance is used up — you pay the full price for these days.");
    const r = await book(ada, inst);
    if (!r.ok) throw new Error(r.message);
    expect(Number((await paymentOf(r.reference)).amount_kobo)).toBe(65000);
    expect(Number((await bookingOf(ada, inst)).subsidy_kobo)).toBe(0);
  });

  it('a week booking subsidises the days the balance covers, in date order, then full price', async () => {
    const { company, ada, driver, inst } = await scene('prepaid', { kind: 'fixed', amount_kobo: 30000 }, weekly);
    await seedPrepaid(company, driver, 70000);
    const q = await quote(ada, inst, 'week');
    expect(q.lines.map((l) => l.subsidyKobo)).toEqual([30000, 30000, 10000, 0, 0]);
    expect(q.totalKobo).toBe(5 * 65000 - 70000);
    expect(q.note).toBe("Acme Ltd covers ₦700 on 3 of 5 days. Your company's ride balance is used up — you pay the full price for these days.");
    const r = await book(ada, inst, 'week');
    if (!r.ok) throw new Error(r.message);
    expect(Number((await paymentOf(r.reference)).amount_kobo)).toBe(5 * 65000 - 70000);
    const { data: avail } = await db.rpc('company_prepaid_available_at', { p_company: company, p_now: NOW.toISOString() });
    expect(Number(avail)).toBe(0);
  });

  it('two staff booking at once never reserve more than the balance', async () => {
    const company = await makeCompany('prepaid', { kind: 'fixed', amount_kobo: 30000 });
    const driver = await makeUser({ driver: true });
    const [a, b] = [await makeUser(), await makeUser()];
    for (const u of [driver, a, b]) await join(company, u);
    await seedPrepaid(company, driver, 40000);
    // Two different trips, so only the company row lock (not an instance lock) serialises the holds.
    const [instA, instB] = [await post(driver), await post(driver, { oneOffDate: '2026-12-04' })];
    const results = await Promise.all([book(a, instA), book(b, instB)]);
    const { data: rows } = await db.from('bookings').select('subsidy_kobo').in('trip_instance_id', [instA, instB]).eq('status', 'pending_payment');
    const reserved = (rows ?? []).map((x) => Number(x.subsidy_kobo)).sort((x, y) => y - x);
    expect(reserved.reduce((s, x) => s + x, 0)).toBeLessThanOrEqual(40000);
    expect(reserved[0]).toBe(30000);
    expect(results.filter((x) => x.ok)).not.toHaveLength(0);
    for (const x of results) if (!x.ok) expect(x.message).toBe('Prices or seats changed. Please review again.');
  });
});

describe('concurrent holds in SQL', () => {
  const hold = (passenger: string, inst: string, subsidy: number) => db.rpc('create_booking_hold', {
    p_reference: `ss_${randomInt(1e9)}`, p_passenger: passenger, p_provider: 'fake', p_now: NOW.toISOString(), p_hold_minutes: 15,
    p_items: [{ instance_id: inst, pickup_position: 0, dropoff_position: 2, segment_m: 15915, seat_price_kobo: 65000, booking_fee_kobo: 0, subsidy_kobo: subsidy }],
  });

  it('two 30000 holds at once against a 40000 prepaid balance: exactly one is refused', async () => {
    const company = await makeCompany('prepaid', { kind: 'fixed', amount_kobo: 30000 });
    const driver = await makeUser({ driver: true });
    const [a, b] = [await makeUser(), await makeUser()];
    for (const u of [driver, a, b]) await join(company, u);
    await seedPrepaid(company, driver, 40000);
    const [instA, instB] = [await post(driver), await post(driver, { oneOffDate: '2026-12-04' })];
    const results = await Promise.all([hold(a, instA, 30000), hold(b, instB, 30000)]);
    expect(results.map((r) => r.error?.message ?? 'ok').sort()).toEqual(['SUBSIDY_CHANGED', 'ok']);
    const { data: avail } = await db.rpc('company_prepaid_available_at', { p_company: company, p_now: NOW.toISOString() });
    expect(Number(avail)).toBe(10000);
  });

  it('one staff member\'s two holds at once cannot pass the monthly cap together', async () => {
    const { ada, driver } = await scene('invoice', { kind: 'fixed', amount_kobo: 30000, monthly_cap_kobo: 40000 });
    const [i1, i2] = [await post(driver, { oneOffDate: '2026-12-04' }), await post(driver, { oneOffDate: '2026-12-05' })];
    const results = await Promise.all([hold(ada, i1, 30000), hold(ada, i2, 30000)]);
    expect(results.map((r) => r.error?.message ?? 'ok').sort()).toEqual(['SUBSIDY_CHANGED', 'ok']);
  });
});

describe('monthly cap', () => {
  it('caps a staff member across bookings in the same Lagos month', async () => {
    const { company, ada, driver } = await scene('invoice', { kind: 'fixed', amount_kobo: 30000, monthly_cap_kobo: 40000 });
    const first = await bookingInst(driver, '2026-12-03');
    const second = await bookingInst(driver, '2026-12-04');
    const r1 = await book(ada, first);
    if (!r1.ok) throw new Error(r1.message);
    expect((await quote(ada, second)).lines[0].subsidyKobo).toBe(10000);
    const { data: used } = await db.rpc('company_subsidy_used_at', { p_company: company, p_user: ada, p_month: '2026-12', p_now: NOW.toISOString() });
    expect(Number(used)).toBe(30000);
  });

  it('a ride the staff member cancels frees their cap again', async () => {
    const { ada, driver } = await scene('invoice', { kind: 'fixed', amount_kobo: 30000, monthly_cap_kobo: 30000 });
    const [first, second] = [await bookingInst(driver, '2026-12-03'), await bookingInst(driver, '2026-12-04')];
    const r1 = await book(ada, first);
    if (!r1.ok) throw new Error(r1.message);
    await pay(r1.reference);
    expect((await quote(ada, second)).lines[0].subsidyKobo).toBe(0); // at the cap
    const c = await cancelBookingAsPassenger({ db, now: () => NOW }, ada, (await bookingOf(ada, first)).id);
    expect(c.ok).toBe(true);
    expect((await quote(ada, second)).lines[0].subsidyKobo).toBe(30000);
    const r2 = await book(ada, second);
    if (!r2.ok) throw new Error(r2.message);
    expect(Number((await bookingOf(ada, second)).subsidy_kobo)).toBe(30000);
  });

  it('a not_boarded subsidised ride still counts against the cap and the prepaid balance', async () => {
    const { company, ada, driver } = await scene('prepaid', { kind: 'fixed', amount_kobo: 30000, monthly_cap_kobo: 50000 });
    await seedPrepaid(company, driver, 40000);
    const [first, second] = [await bookingInst(driver, '2026-12-03'), await bookingInst(driver, '2026-12-04')];
    const r1 = await book(ada, first);
    if (!r1.ok) throw new Error(r1.message);
    await pay(r1.reference);
    // The trip ended without the passenger boarding (end_instance); unanswered, complete_unconfirmed later charges it.
    await db.from('bookings').update({ status: 'not_boarded' }).eq('id', (await bookingOf(ada, first)).id).throwOnError();
    const { data: used } = await db.rpc('company_subsidy_used_at', { p_company: company, p_user: ada, p_month: '2026-12', p_now: NOW.toISOString() });
    expect(Number(used)).toBe(30000);
    const { data: avail } = await db.rpc('company_prepaid_available_at', { p_company: company, p_now: NOW.toISOString() });
    expect(Number(avail)).toBe(10000);
    expect((await quote(ada, second)).lines[0].subsidyKobo).toBe(10000);
  });

  it('SQL refuses a hold whose subsidy breaks the rule or the cap', async () => {
    const { ada, inst } = await scene('invoice', { kind: 'fixed', amount_kobo: 30000, monthly_cap_kobo: 20000 });
    const hold = (subsidy: number) => db.rpc('create_booking_hold', {
      p_reference: `ss_${randomInt(1e9)}`, p_passenger: ada, p_provider: 'fake', p_now: NOW.toISOString(), p_hold_minutes: 15,
      p_items: [{ instance_id: inst, pickup_position: 0, dropoff_position: 2, segment_m: 15915, seat_price_kobo: 65000, booking_fee_kobo: 0, subsidy_kobo: subsidy }],
    });
    expect((await hold(30000)).error?.message).toBe('SUBSIDY_CHANGED'); // over the 20000 cap
    expect((await hold(20000)).error).toBeNull();
  });

  it('SQL refuses any subsidy on a public trip', async () => {
    const { ada, driver } = await scene('invoice', { kind: 'full' });
    const inst = await post(driver, { visibility: 'public' });
    const { error } = await db.rpc('create_booking_hold', {
      p_reference: `ss_${randomInt(1e9)}`, p_passenger: ada, p_provider: 'fake', p_now: NOW.toISOString(), p_hold_minutes: 15,
      p_items: [{ instance_id: inst, pickup_position: 0, dropoff_position: 2, segment_m: 15915, seat_price_kobo: 65000, booking_fee_kobo: 10000, subsidy_kobo: 65000 }],
    });
    expect(error?.message).toBe('SUBSIDY_CHANGED');
  });
});

async function bookingInst(driver: string, date: string): Promise<string> {
  return post(driver, { oneOffDate: date });
}

describe('full subsidy: nothing to pay', () => {
  it('confirms directly without the payment provider and issues a boarding code', async () => {
    const { ada, inst } = await scene('invoice', { kind: 'full' });
    const q = await quote(ada, inst);
    expect(q.totalKobo).toBe(0);
    const provider = new CountingProvider(db);
    const r = await book(ada, inst, 'day', provider);
    if (!r.ok) throw new Error(r.message);
    expect(provider.charges).toBe(0);
    const p = await paymentOf(r.reference);
    expect(p).toMatchObject({ amount_kobo: 0, provider: 'none', status: 'success' });
    const b = await bookingOf(ada, inst);
    expect(b.status).toBe('confirmed');
    expect(b.boarding_code).toMatch(/^\d{4}$/);
    const { data: led } = await db.from('ledger_entries').select('id').eq('payment_id', p.id);
    expect(led).toHaveLength(0);
    // The return page's confirm is a no-op for a ₦0 payment.
    expect((await confirmPayment({ db, payments: provider, now: () => NOW }, r.reference)).status).toBe('already_processed');
  });

  it('on an approve-mode trip it becomes a request; a decline posts nothing', async () => {
    const { ada, driver, inst } = await scene('invoice', { kind: 'full' }, { bookingMode: 'approve' });
    const r = await book(ada, inst);
    if (!r.ok) throw new Error(r.message);
    const b = await bookingOf(ada, inst);
    expect(b.status).toBe('requested');
    expect(b.request_expires_at).not.toBeNull();
    const d = await decideRequest({ db, now: () => NOW }, driver, b.payment_id, false);
    expect(d.ok).toBe(true);
    expect((await bookingOf(ada, inst)).status).toBe('declined');
    const { data: led } = await db.from('ledger_entries').select('id').eq('payment_id', b.payment_id);
    expect(led).toHaveLength(0);
    expect(await balance('refund_payable', { booking_id: b.id })).toBe(0);
  });
});

describe('removed staff', () => {
  it('keeps the subsidy on bookings made before removal; new bookings get none', async () => {
    const { ada, driver, company, inst } = await scene('invoice', { kind: 'percent', percent: 50 }, { visibility: 'both' });
    const r = await book(ada, inst);
    if (!r.ok) throw new Error(r.message);
    await pay(r.reference);
    await db.from('company_members').update({ status: 'removed', removed_at: NOW.toISOString() }).eq('user_id', ada).eq('company_id', company).throwOnError();
    const b = await bookingOf(ada, inst);
    expect(b.status).toBe('confirmed');
    expect(Number(b.subsidy_kobo)).toBe(32500);
    const other = await post(driver, { visibility: 'both', oneOffDate: '2026-12-04' });
    const q = await quote(ada, other);
    expect(q.lines[0]).toMatchObject({ subsidyKobo: 0, bookingFeeKobo: 10000, payKobo: 75000 });
  });

  it('a lapsed subsidised hold paid late after removal is refunded what was paid', async () => {
    const { ada, company, inst } = await scene('invoice', { kind: 'percent', percent: 50 });
    const r = await book(ada, inst);
    if (!r.ok) throw new Error(r.message);
    await db.from('company_members').update({ status: 'removed', removed_at: NOW.toISOString() }).eq('user_id', ada).eq('company_id', company).throwOnError();
    const late = new Date(NOW.getTime() + 30 * 60_000); // the 15-minute hold has lapsed
    expect((await pay(r.reference, late)).status).toBe('refund_due');
    const b = await bookingOf(ada, inst);
    expect(b.status).toBe('refund_due');
    expect(await balance('refund_payable', { booking_id: b.id })).toBe(32500);
    await expectBalanced(b.payment_id);
  });
});
