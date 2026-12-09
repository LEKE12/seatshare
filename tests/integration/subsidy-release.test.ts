import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { cancelBookingAsPassenger } from '@/features/cancel/cancel';
import { getDriverEarnings } from '@/features/settlement/earnings';
import { runJobs } from '@/features/jobs/run';
import { releaseJob } from '@/features/jobs/release';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const maps = new FakeMapsProvider();
const NOW = new Date('2026-12-02T09:00:00Z'); // the trip departs 2026-12-03 05:45Z
const HALF_TIER = new Date('2026-12-03T03:00:00Z'); // 2h45m before departure
const NO_REFUND_TIER = new Date('2026-12-03T05:00:00Z'); // 45 min before departure
const MIN = 60_000;
const users: string[] = [];
const companies: string[] = [];
const iso = (d: Date) => d.toISOString();

async function makeUser(opts: { driver?: boolean; admin?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
    is_admin: opts.admin ?? false,
  }).eq('id', data.user.id).throwOnError();
  if (opts.driver) {
    await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `R${randomInt(100000, 999999)}XY`,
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
    { txn_id: txn, account: 'paystack_cash', payment_id: pay!.id, debit_kobo: kobo, credit_kobo: 0 },
    { txn_id: txn, account: 'company_prepaid', payment_id: pay!.id, company_id: company, debit_kobo: 0, credit_kobo: kobo },
  ]).throwOnError();
}

const oneOff: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: false, hasAc: true, quietRide: false, visibility: 'group',
};

/** A company with a member driver and a member passenger, a group trip by that driver, and a paid booking (seat 65000). */
async function scene(billing: 'invoice' | 'prepaid', rule: Rule, prepaid = 0) {
  const company = await makeCompany(billing, rule);
  const driver = await makeUser({ driver: true });
  const ada = await makeUser();
  await join(company, driver);
  await join(company, ada);
  if (prepaid > 0) await seedPrepaid(company, driver, prepaid);
  const t = await postTrip({ db, maps, now: () => NOW }, driver, oneOff);
  if (!t.ok) throw new Error(t.message);
  const { data: inst } = await db.from('trip_instances').select('id, departure_at').eq('trip_id', t.tripId).single();
  const req = { instanceId: inst!.id, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const };
  const q = await quoteBooking({ db, now: () => NOW }, ada, req);
  if (!q.ok) throw new Error(q.message);
  const r = await startBooking({ db, payments: new FakePaymentProvider(db), now: () => NOW }, ada,
    { ...req, expectedTotalKobo: q.quote.totalKobo });
  if (!r.ok) throw new Error(r.message);
  if (q.quote.totalKobo > 0) {
    await db.from('fake_payment_charges').insert({ reference: r.reference, status: 'success', amount_kobo: q.quote.totalKobo }).throwOnError();
    await confirmPayment({ db, payments: new FakePaymentProvider(db), now: () => NOW }, r.reference);
  }
  const { data: b } = await db.from('bookings').select('*').eq('trip_instance_id', inst!.id).eq('passenger_id', ada).single();
  expect(b!.status).toBe('confirmed');
  return { company, driver, ada, inst: inst!.id, dep: new Date(inst!.departure_at), booking: b! };
}

/** Ends the instance 40 min after departure and puts the booking in a finished status. Returns the release time. */
async function finish(s: { inst: string; dep: Date; booking: { id: string } }, status?: 'completed' | 'no_show') {
  const ended = new Date(s.dep.getTime() + 40 * MIN);
  await db.from('trip_instances').update({ status: 'completed', ended_at: iso(ended) }).eq('id', s.inst).throwOnError();
  if (status) await db.from('bookings').update({ status }).eq('id', s.booking.id).throwOnError();
  return new Date(ended.getTime() + 121 * MIN);
}
async function release(bookingId: string, at: Date): Promise<number> {
  const { data, error } = await db.rpc('release_booking', { p_booking: bookingId, p_now: iso(at) });
  if (error) throw error;
  return Number(data);
}
async function balance(account: string, filter: { booking_id?: string; company_id?: string; driver_id?: string }) {
  let q = db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('account', account);
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}
/** Debit-side balance (assets): what the company owes. */
const receivable = async (company: string) => 0 - (await balance('company_receivable', { company_id: company }));
const prepaid = (company: string) => balance('company_prepaid', { company_id: company });
async function available(company: string, at: Date) {
  const { data, error } = await db.rpc('company_prepaid_available_at', { p_company: company, p_now: iso(at) });
  if (error) throw error;
  return Number(data);
}
/** Every transaction touching this booking balances. */
async function expectBalanced(bookingId: string) {
  const { data: rows } = await db.from('ledger_entries').select('txn_id').eq('booking_id', bookingId);
  const txns = [...new Set((rows ?? []).map((r) => r.txn_id))];
  expect(txns.length).toBeGreaterThan(0);
  const { data: all } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').in('txn_id', txns);
  const d = (all ?? []).reduce((a, r) => a + Number(r.debit_kobo), 0);
  const c = (all ?? []).reduce((a, r) => a + Number(r.credit_kobo), 0);
  expect(d).toBe(c);
}
async function releasedKobo(bookingId: string) {
  const { data } = await db.from('bookings').select('subsidy_released_kobo, released_at').eq('id', bookingId).single();
  return { kobo: Number(data!.subsidy_released_kobo), at: data!.released_at };
}

afterAll(async () => {
  for (const id of companies) await db.from('company_members').delete().eq('company_id', id);
  for (const id of users.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
  for (const id of companies.splice(0)) {
    await db.from('company_subsidy_rules').delete().eq('company_id', id);
    await db.from('companies').delete().eq('id', id); // kept when ledger rows still name it
  }
});

describe('release of a subsidised booking', () => {
  it('invoice mode: the driver gets the full seat, the company owes its share, and the ledger balances', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    expect(Number(s.booking.subsidy_kobo)).toBe(32500);
    const at = await finish(s, 'completed');
    expect(await release(s.booking.id, at)).toBe(65000);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(65000);
    expect(await balance('driver_payable', { booking_id: s.booking.id })).toBe(0);
    expect(await receivable(s.company)).toBe(32500);
    expect(await prepaid(s.company)).toBe(0);
    expect(await releasedKobo(s.booking.id)).toMatchObject({ kobo: 32500 });
    await expectBalanced(s.booking.id);
    expect(await release(s.booking.id, at)).toBe(0); // a second release is a no-op
    expect(await receivable(s.company)).toBe(32500);
  });

  it('prepaid mode: the prepaid balance pays the share, and availability stays consistent', async () => {
    const s = await scene('prepaid', { kind: 'percent', percent: 50 }, 100000);
    const at = await finish(s, 'completed');
    expect(await available(s.company, at)).toBe(67500); // reserved before release
    expect(await release(s.booking.id, at)).toBe(65000);
    expect(await prepaid(s.company)).toBe(67500);
    expect(await available(s.company, at)).toBe(67500); // debited and no longer reserved
    expect(await receivable(s.company)).toBe(0);
    await expectBalanced(s.booking.id);
  });

  it('prepaid mode: a shortfall below 0 goes to company_receivable', async () => {
    const s = await scene('prepaid', { kind: 'percent', percent: 50 }, 40000);
    // The company's prepaid balance drops to 20000 (e.g. a refund of unused balance) after the booking was made.
    const txn = crypto.randomUUID();
    await db.from('ledger_entries').insert([
      { txn_id: txn, account: 'company_prepaid', company_id: s.company, debit_kobo: 20000, credit_kobo: 0 },
      { txn_id: txn, account: 'platform_fees', debit_kobo: 0, credit_kobo: 20000 },
    ]).throwOnError();
    const at = await finish(s, 'completed');
    expect(await release(s.booking.id, at)).toBe(65000);
    expect(await prepaid(s.company)).toBe(0);
    expect(await receivable(s.company)).toBe(12500);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(65000);
    await expectBalanced(s.booking.id);
  });

  it('no_show: the company pays its full share', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const at = await finish(s, 'no_show');
    expect(await release(s.booking.id, at)).toBe(65000);
    expect(await receivable(s.company)).toBe(32500);
  });

  it('half-tier passenger cancel: the company pays in proportion to what the driver kept', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const c = await cancelBookingAsPassenger({ db, now: () => HALF_TIER }, s.ada, s.booking.id);
    expect(c).toEqual({ ok: true, refundKobo: 16250 });
    const at = await finish(s);
    expect(await release(s.booking.id, at)).toBe(32500);
    expect(await receivable(s.company)).toBe(16250);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(32500);
    expect(await releasedKobo(s.booking.id)).toMatchObject({ kobo: 16250 });
    await expectBalanced(s.booking.id);
  });

  it('full-tier passenger cancel: the company is never charged', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const c = await cancelBookingAsPassenger({ db, now: () => NOW }, s.ada, s.booking.id);
    expect(c).toEqual({ ok: true, refundKobo: 32500 });
    const at = await finish(s);
    expect(await release(s.booking.id, at)).toBe(0);
    expect(await receivable(s.company)).toBe(0);
  });

  it('a ₦0 (fully subsidised) booking completed: the driver gets the whole seat from the company', async () => {
    const s = await scene('invoice', { kind: 'full' });
    expect(Number(s.booking.subsidy_kobo)).toBe(65000);
    const at = await finish(s, 'completed');
    const { data: due } = await db.rpc('due_releases', { p_now: iso(at) });
    expect(due).toContain(s.booking.id);
    const r = await runJobs({ db, notifier: new FakeNotifier(db), payments: new FakePaymentProvider(db) }, at, [releaseJob]);
    expect(r.release).toBeGreaterThanOrEqual(1);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(65000);
    expect(await receivable(s.company)).toBe(65000);
    expect((await releasedKobo(s.booking.id)).at).not.toBeNull();
    await expectBalanced(s.booking.id);
    const { data: dueAfter } = await db.rpc('due_releases', { p_now: iso(at) });
    expect(dueAfter).not.toContain(s.booking.id);
  });

  it('a ₦0 booking cancelled in the full-refund tier: no company share, and it leaves the release queue', async () => {
    const s = await scene('prepaid', { kind: 'full' }, 100000);
    expect((await cancelBookingAsPassenger({ db, now: () => NOW }, s.ada, s.booking.id)).ok).toBe(true);
    const at = await finish(s);
    expect(await release(s.booking.id, at)).toBe(0);
    expect(await prepaid(s.company)).toBe(100000);
    expect(await receivable(s.company)).toBe(0);
    expect(await releasedKobo(s.booking.id)).toMatchObject({ kobo: 0 });
    const { data: due } = await db.rpc('due_releases', { p_now: iso(at) });
    expect(due).not.toContain(s.booking.id);
  });

  it('a ₦0 booking cancelled late: the company pays the fraction the driver keeps under the tier', async () => {
    for (const [when, share] of [[HALF_TIER, 32500], [NO_REFUND_TIER, 65000]] as const) {
      const s = await scene('invoice', { kind: 'full' });
      expect((await cancelBookingAsPassenger({ db, now: () => when }, s.ada, s.booking.id)).ok).toBe(true);
      const at = await finish(s);
      expect(await release(s.booking.id, at)).toBe(share);
      expect(await receivable(s.company)).toBe(share);
      expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(share);
      expect(await releasedKobo(s.booking.id)).toMatchObject({ kobo: share });
      await expectBalanced(s.booking.id);
    }
  });

  it('a ₦0 half-tier cancel with an odd subsidy floors the company share like the half refund', async () => {
    const s = await scene('invoice', { kind: 'fixed', amount_kobo: 65001 }); // fixed caps at the seat: 65000
    expect(Number(s.booking.subsidy_kobo)).toBe(65000);
    // Make the subsidy odd while keeping the booking fully subsidised (seat = subsidy).
    await db.from('bookings').update({ seat_price_kobo: 64999, subsidy_kobo: 64999 }).eq('id', s.booking.id).throwOnError();
    expect((await cancelBookingAsPassenger({ db, now: () => HALF_TIER }, s.ada, s.booking.id)).ok).toBe(true);
    const at = await finish(s);
    expect(await release(s.booking.id, at)).toBe(32499);
    expect(await receivable(s.company)).toBe(32499);
  });

  it('a cancelled_by_driver booking never releases, so the company pays nothing', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const cancelled = new Date(s.dep.getTime() - 60 * MIN);
    await db.from('trip_instances').update({ status: 'cancelled', cancelled_at: iso(cancelled) }).eq('id', s.inst).throwOnError();
    await db.from('bookings').update({ status: 'cancelled_by_driver' }).eq('id', s.booking.id).throwOnError();
    expect(await release(s.booking.id, new Date(cancelled.getTime() + 1000 * MIN))).toBe(0);
    expect(await receivable(s.company)).toBe(0);
  });
});

describe('late passenger cancels hold the cap and the prepaid reservation (final review I-1)', () => {
  /** A second instance of the same driver's group trip on another December day, for rebooking. */
  async function secondInstance(driver: string, date: string) {
    const t = await postTrip({ db, maps, now: () => NOW }, driver, { ...oneOff, oneOffDate: date });
    if (!t.ok) throw new Error(t.message);
    const { data: inst } = await db.from('trip_instances').select('id').eq('trip_id', t.tripId).single();
    return { instanceId: inst!.id, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const };
  }
  const used = async (company: string, user: string, at: Date) => {
    const { data, error } = await db.rpc('company_subsidy_used_at', { p_company: company, p_user: user, p_month: '2026-12', p_now: iso(at) });
    if (error) throw error;
    return Number(data);
  };

  it('a ₦0 booking cancelled with no refund, then rebooked, cannot push company spend past the cap', async () => {
    const s = await scene('invoice', { kind: 'full', monthly_cap_kobo: 65000 });
    expect((await cancelBookingAsPassenger({ db, now: () => NO_REFUND_TIER }, s.ada, s.booking.id)).ok).toBe(true);
    expect(await used(s.company, s.ada, NO_REFUND_TIER)).toBe(65000); // release will charge the whole seat
    const req = await secondInstance(s.driver, '2026-12-10');
    const q = await quoteBooking({ db, now: () => NO_REFUND_TIER }, s.ada, req);
    if (!q.ok) throw new Error(q.message);
    expect(q.quote.lines[0].subsidyKobo).toBe(0); // the cap is spent
    // SQL refuses a hold that claims the subsidy anyway.
    const { error } = await db.rpc('create_booking_hold', {
      p_reference: `late_${randomInt(1e9)}`, p_passenger: s.ada, p_provider: 'none', p_now: iso(NO_REFUND_TIER), p_hold_minutes: 15,
      p_items: [{ instance_id: req.instanceId, pickup_position: 0, dropoff_position: 2, segment_m: 15915, seat_price_kobo: 65000, booking_fee_kobo: 0, subsidy_kobo: 65000 }],
    });
    expect(error?.message).toContain('SUBSIDY_CHANGED');
    // After release the cap holds what the ledger posted.
    const at = await finish(s);
    expect(await release(s.booking.id, at)).toBe(65000);
    expect(await used(s.company, s.ada, at)).toBe(65000);
    expect(await receivable(s.company)).toBe(65000);
  });

  it('a full-refund cancel still frees the cap', async () => {
    const s = await scene('invoice', { kind: 'full', monthly_cap_kobo: 65000 });
    expect((await cancelBookingAsPassenger({ db, now: () => NOW }, s.ada, s.booking.id)).ok).toBe(true);
    expect(await used(s.company, s.ada, NOW)).toBe(0);
    const req = await secondInstance(s.driver, '2026-12-10');
    const q = await quoteBooking({ db, now: () => NOW }, s.ada, req);
    if (!q.ok) throw new Error(q.message);
    expect(q.quote.lines[0].subsidyKobo).toBe(65000);
  });

  it('prepaid: a half-tier cancel keeps its company share reserved until release, then the ledger holds it', async () => {
    const s = await scene('prepaid', { kind: 'full' }, 100000);
    expect((await cancelBookingAsPassenger({ db, now: () => HALF_TIER }, s.ada, s.booking.id)).ok).toBe(true);
    expect(await available(s.company, HALF_TIER)).toBe(67500); // 100000 − floor(65000 × 50 / 100)
    const at = await finish(s);
    expect(await available(s.company, at)).toBe(67500);
    expect(await release(s.booking.id, at)).toBe(32500);
    expect(await prepaid(s.company)).toBe(67500);
    expect(await available(s.company, at)).toBe(67500);
    expect(await receivable(s.company)).toBe(0);
  });

  it('prepaid: a half-tier cancel of a part-paid booking reserves the pro-rata share', async () => {
    const s = await scene('prepaid', { kind: 'percent', percent: 50 }, 100000);
    expect(await available(s.company, NOW)).toBe(67500);
    expect((await cancelBookingAsPassenger({ db, now: () => HALF_TIER }, s.ada, s.booking.id)).ok).toBe(true);
    expect(await available(s.company, HALF_TIER)).toBe(83750); // the driver keeps 16250, so the company owes 16250
    const at = await finish(s);
    expect(await release(s.booking.id, at)).toBe(32500);
    expect(await available(s.company, at)).toBe(83750);
  });
});

describe('dispute refund before release (final review minor 3)', () => {
  it('a part-paid subsidised booking: the company is charged 0, the passenger gets their part, the reservation is freed', async () => {
    const s = await scene('prepaid', { kind: 'percent', percent: 50 }, 100000);
    const at = await finish(s, 'completed');
    expect(await available(s.company, at)).toBe(67500);
    const admin = await makeUser({ admin: true });
    await db.from('bookings').update({ disputed_at: iso(at) }).eq('id', s.booking.id).throwOnError();
    const { error } = await db.rpc('resolve_dispute', { p_booking: s.booking.id, p_admin: admin, p_outcome: 'refund_seat', p_now: iso(at) });
    if (error) throw error;
    expect(await balance('refund_payable', { booking_id: s.booking.id })).toBe(32500);
    expect(await balance('driver_payable', { booking_id: s.booking.id })).toBe(0);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(0);
    expect(await prepaid(s.company)).toBe(100000);
    expect(await receivable(s.company)).toBe(0);
    expect(await available(s.company, at)).toBe(100000);
    expect(await release(s.booking.id, at)).toBe(0);
    await expectBalanced(s.booking.id);
  });
});

describe('a dispute refund before release frees the cap; after release it still counts', () => {
  const used = async (company: string, user: string, at: Date) => {
    const { data, error } = await db.rpc('company_subsidy_used_at', { p_company: company, p_user: user, p_month: '2026-12', p_now: iso(at) });
    if (error) throw error;
    return Number(data);
  };
  async function resolve(bookingId: string, outcome: 'refund_seat' | 'refund_all', at: Date) {
    const admin = await makeUser({ admin: true });
    await db.from('bookings').update({ disputed_at: iso(at) }).eq('id', bookingId).throwOnError();
    const { error } = await db.rpc('resolve_dispute', { p_booking: bookingId, p_admin: admin, p_outcome: outcome, p_now: iso(at) });
    if (error) throw error;
  }

  it.each(['refund_seat', 'refund_all'] as const)('%s before release: the whole subsidy leaves the cap', async (outcome) => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const at = await finish(s, 'completed');
    expect(await used(s.company, s.ada, at)).toBe(32500);
    await resolve(s.booking.id, outcome, at);
    const { data: b } = await db.from('bookings').select('refunded_before_release').eq('id', s.booking.id).single();
    expect(b!.refunded_before_release).toBe(true);
    expect(await used(s.company, s.ada, at)).toBe(0);
    expect(await receivable(s.company)).toBe(0);
  });

  it('refund after release still counts against the cap (Phase 4 ruling)', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const at = await finish(s, 'completed');
    await release(s.booking.id, at);
    await resolve(s.booking.id, 'refund_seat', at);
    const { data: b } = await db.from('bookings').select('refunded_before_release').eq('id', s.booking.id).single();
    expect(b!.refunded_before_release).toBe(false);
    expect(await used(s.company, s.ada, at)).toBe(32500);
  });

  it('a dispute released to the driver keeps counting', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const at = await finish(s, 'completed');
    const admin = await makeUser({ admin: true });
    await db.from('bookings').update({ disputed_at: iso(at) }).eq('id', s.booking.id).throwOnError();
    await db.rpc('resolve_dispute', { p_booking: s.booking.id, p_admin: admin, p_outcome: 'release', p_now: iso(at) }).throwOnError();
    expect(await used(s.company, s.ada, at)).toBe(32500);
  });
});

describe('dispute refund after release', () => {
  async function disputeAndResolve(bookingId: string, outcome: 'refund_seat' | 'refund_all', at: Date) {
    const admin = await makeUser({ admin: true });
    await db.from('bookings').update({ disputed_at: iso(at) }).eq('id', bookingId).throwOnError();
    const { error } = await db.rpc('resolve_dispute', { p_booking: bookingId, p_admin: admin, p_outcome: outcome, p_now: iso(at) });
    if (error) throw error;
  }

  it('refund_seat: the driver loses the full seat, the passenger gets what they paid, the company gets its share back', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    const at = await finish(s, 'completed');
    await release(s.booking.id, at);
    await disputeAndResolve(s.booking.id, 'refund_seat', at);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(0);
    expect(await balance('refund_payable', { booking_id: s.booking.id })).toBe(32500);
    expect(await receivable(s.company)).toBe(0);
    await expectBalanced(s.booking.id);
  });

  it('refund_all in prepaid mode credits the prepaid balance back', async () => {
    const s = await scene('prepaid', { kind: 'percent', percent: 50 }, 100000);
    const at = await finish(s, 'completed');
    await release(s.booking.id, at);
    expect(await prepaid(s.company)).toBe(67500);
    await disputeAndResolve(s.booking.id, 'refund_all', at);
    expect(await prepaid(s.company)).toBe(100000);
    expect(await available(s.company, at)).toBe(100000);
    expect(await balance('refund_payable', { booking_id: s.booking.id })).toBe(32500);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(0);
    await expectBalanced(s.booking.id);
  });

  it('refund_seat on a ₦0 booking returns the whole seat to the company and nothing to the passenger', async () => {
    const s = await scene('invoice', { kind: 'full' });
    const at = await finish(s, 'completed');
    await release(s.booking.id, at);
    await disputeAndResolve(s.booking.id, 'refund_seat', at);
    expect(await receivable(s.company)).toBe(0);
    expect(await balance('refund_payable', { booking_id: s.booking.id })).toBe(0);
    expect(await balance('driver_available', { booking_id: s.booking.id })).toBe(0);
  });
});

describe('driver earnings and admin totals', () => {
  it('pending shows the full seat price for a subsidised booking before release', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    await finish(s, 'completed');
    const e = await getDriverEarnings(db, s.driver);
    expect(e.pendingKobo).toBe(65000);
    expect(e.recent).toHaveLength(1);
    expect(e.recent[0]).toMatchObject({ amountKobo: 65000, state: 'pending' });
  });

  it('pending shows the full seat for a ₦0 booking, and the released row shows it too', async () => {
    const s = await scene('invoice', { kind: 'full' });
    const at = await finish(s, 'completed');
    let e = await getDriverEarnings(db, s.driver);
    expect(e.pendingKobo).toBe(65000);
    expect(e.recent[0]).toMatchObject({ amountKobo: 65000, state: 'pending' });
    await release(s.booking.id, at);
    e = await getDriverEarnings(db, s.driver);
    expect(e.pendingKobo).toBe(0);
    expect(e.availableKobo).toBe(65000);
    expect(e.recent[0]).toMatchObject({ amountKobo: 65000, state: 'available' });
  });

  it('pending for a half-tier cancel includes the company share the driver will get', async () => {
    const s = await scene('invoice', { kind: 'percent', percent: 50 });
    await cancelBookingAsPassenger({ db, now: () => HALF_TIER }, s.ada, s.booking.id);
    await finish(s);
    expect((await getDriverEarnings(db, s.driver)).pendingKobo).toBe(32500);
  });

  it('ledger_totals lists the company accounts and debits equal credits across the whole ledger', async () => {
    const { data, error } = await db.rpc('ledger_totals');
    if (error) throw error;
    const accounts = (data ?? []).map((r) => r.account);
    expect(accounts).toEqual(expect.arrayContaining(['company_prepaid', 'company_receivable']));
    const d = (data ?? []).reduce((a, r) => a + Number(r.debit_kobo), 0);
    const c = (data ?? []).reduce((a, r) => a + Number(r.credit_kobo), 0);
    expect(d).toBe(c);
  });
});
