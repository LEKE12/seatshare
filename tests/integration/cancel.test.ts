import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { quoteBooking, type BookingPeriod } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { searchTrips } from '@/features/search/search';
import {
  cancelBookingAsPassenger, cancelInstanceAsDriver, cancelRemainingAsPassenger, stopTripAsDriver,
} from '@/features/cancel/cancel';
import { deleteUserAndData } from '../../scripts/delete-user-core';
import { driverNoShowsJob } from '@/features/jobs/driver-no-shows';
import { releaseJob } from '@/features/jobs/release';
import { setUserStatus } from '@/features/admin/users';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const maps = new FakeMapsProvider();
const payments = new FakePaymentProvider(db);
const NOW = new Date('2026-12-02T09:00:00Z');
const H = 3_600_000;
const FEE = 10000;
const DEP = new Date('2026-12-03T05:45:00Z'); // 06:45 Lagos
const before = (hours: number, dep: Date = DEP) => new Date(dep.getTime() - hours * H);
const depsAt = (now: Date) => ({ db, notifier: new FakeNotifier(db), now: () => now });

async function makeUser(opts: { driver?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db.from('profiles').update({
    first_name: opts.driver ? 'Bisi' : 'Tunde', last_name: opts.driver ? 'Lawal' : 'Bakare',
    date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id);
  if (e) throw e;
  if (opts.driver) {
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
const weekdays: NewTripInput = {
  kind: 'repeating', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45', daysOfWeek: [1, 2, 3, 4, 5],
  startDate: '2026-12-02', endDate: null, seatsOffered: 3, ratePerKmKobo: 4000,
  womenOnly: false, noSmoking: true, hasAc: true, quietRide: false,
};
async function post(driver: string, input: NewTripInput = oneOff): Promise<string> {
  const r = await postTrip({ db, maps, now: () => NOW }, driver, input);
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
async function instances(tripId: string) {
  const { data } = await db.from('trip_instances').select('id, departure_at, status').eq('trip_id', tripId).order('departure_at');
  return data!;
}
/** Books and pays (confirms) a seat; returns the booking ids of the payment. */
async function paid(passenger: string, instanceId: string, period: BookingPeriod = 'day') {
  const req = { instanceId, pickupPosition: 0, dropoffPosition: 2, period };
  const q = await quoteBooking({ db, now: () => NOW }, passenger, req);
  if (!q.ok) throw new Error(q.message);
  const r = await startBooking({ db, payments, now: () => NOW }, passenger, { ...req, expectedTotalKobo: q.quote.totalKobo });
  if (!r.ok) throw new Error(r.message);
  const reference = (r as { reference: string }).reference;
  await db.from('fake_payment_charges').insert({ reference, status: 'success', amount_kobo: q.quote.totalKobo });
  await confirmPayment({ db, payments, now: () => NOW }, reference);
  const { data: pay } = await db.from('payments').select('id').eq('reference', reference).single();
  const { data: rows } = await db.from('bookings').select('id, trip_instance_id, seat_price_kobo, status')
    .eq('payment_id', pay!.id);
  return { paymentId: pay!.id, bookings: rows! };
}
async function balance(account: string, bookingId: string): Promise<number> {
  const { data } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('account', account).eq('booking_id', bookingId);
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}
async function status(bookingId: string) {
  const { data } = await db.from('bookings').select('status').eq('id', bookingId).single();
  return data!.status;
}
async function single() {
  const driver = await makeUser({ driver: true });
  const [inst] = await instances(await post(driver));
  const passenger = await makeUser();
  const { bookings } = await paid(passenger, inst.id);
  const b = bookings[0];
  return { driver, inst, passenger, b, seat: Number(b.seat_price_kobo) };
}
const strikesOf = async (driver: string) =>
  (await db.from('driver_strikes').select('tier').eq('driver_id', driver)).data ?? [];

afterEach(async () => {
  for (const id of created.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
});

describe('passenger cancel tiers', () => {
  it('13 h before: full seat refund via debit driver_payable / credit refund_payable; fee stays', async () => {
    const { passenger, b, seat } = await single();
    const r = await cancelBookingAsPassenger(depsAt(before(13)), passenger, b.id);
    expect(r).toEqual({ ok: true, refundKobo: seat });
    expect(await status(b.id)).toBe('cancelled_by_passenger');
    const { data: led } = await db.from('ledger_entries').select('account, debit_kobo, credit_kobo').eq('booking_id', b.id)
      .order('created_at');
    const debitsDp = led!.filter((l) => l.account === 'driver_payable' && Number(l.debit_kobo) > 0);
    const creditsRef = led!.filter((l) => l.account === 'refund_payable' && Number(l.credit_kobo) > 0);
    expect(debitsDp.map((l) => Number(l.debit_kobo))).toEqual([seat]);
    expect(creditsRef.map((l) => Number(l.credit_kobo))).toEqual([seat]);
    expect(await balance('driver_payable', b.id)).toBe(0);
    expect(await balance('platform_fees', b.id)).toBe(FEE);
    expect(await balance('refund_payable', b.id)).toBe(seat);
  });

  it('exactly 12 h is full, 6 h is half, 30 min is nothing but still cancelled', async () => {
    const a = await single();
    expect(await cancelBookingAsPassenger(depsAt(before(12)), a.passenger, a.b.id)).toEqual({ ok: true, refundKobo: a.seat });
    const h = await single();
    expect(await cancelBookingAsPassenger(depsAt(before(6)), h.passenger, h.b.id)).toEqual({ ok: true, refundKobo: Math.floor(h.seat / 2) });
    expect(await balance('driver_payable', h.b.id)).toBe(h.seat - Math.floor(h.seat / 2));
    const n = await single();
    expect(await cancelBookingAsPassenger(depsAt(before(0.5)), n.passenger, n.b.id)).toEqual({ ok: true, refundKobo: 0 });
    expect(await status(n.b.id)).toBe('cancelled_by_passenger');
    expect(await balance('driver_payable', n.b.id)).toBe(n.seat);
    expect(await balance('refund_payable', n.b.id)).toBe(0);
  });

  it('a requested booking is refunded in full, fee included', async () => {
    const { passenger, b, seat } = await single();
    await db.from('bookings').update({ status: 'requested' }).eq('id', b.id);
    expect(await cancelBookingAsPassenger(depsAt(before(0.5)), passenger, b.id)).toEqual({ ok: true, refundKobo: seat + FEE });
    expect(await balance('platform_fees', b.id)).toBe(0);
    expect(await balance('driver_payable', b.id)).toBe(0);
  });

  it('only the passenger can cancel, and only once', async () => {
    const { passenger, b } = await single();
    const other = await makeUser();
    const msg = "This booking can't be cancelled.";
    expect(await cancelBookingAsPassenger(depsAt(before(13)), other, b.id)).toEqual({ ok: false, message: msg });
    expect((await cancelBookingAsPassenger(depsAt(before(13)), passenger, b.id)).ok).toBe(true);
    expect(await cancelBookingAsPassenger(depsAt(before(13)), passenger, b.id)).toEqual({ ok: false, message: msg });
    expect(await balance('refund_payable', b.id)).toBeGreaterThan(0);
    expect(await cancelBookingAsPassenger(depsAt(before(13)), passenger, 'not-a-uuid')).toEqual({ ok: false, message: msg });
  });

  it('concurrent cancels refund once', async () => {
    const { passenger, b, seat } = await single();
    const rs = await Promise.all([1, 2, 3].map(() => cancelBookingAsPassenger(depsAt(before(13)), passenger, b.id)));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await balance('refund_payable', b.id)).toBe(seat);
  });

  it('cancel all remaining cancels only future scheduled days, each by its own tier', async () => {
    const driver = await makeUser({ driver: true });
    const all = await instances(await post(driver, weekdays));
    const monday = all.find((i) => i.departure_at === '2026-12-07T05:45:00+00:00')!;
    const p = await makeUser();
    const { paymentId, bookings } = await paid(p, monday.id, 'week');
    expect(bookings).toHaveLength(5);
    const seat = Number(bookings[0].seat_price_kobo);
    const now = new Date('2026-12-08T00:00:00Z'); // Mon departed; Tue 5.75 h (half); Wed-Fri > 12 h
    const r = await cancelRemainingAsPassenger(depsAt(now), p, paymentId);
    expect(r).toEqual({ ok: true, cancelled: 4, refundKobo: Math.floor(seat / 2) + 3 * seat });
    const { data: rows } = await db.from('bookings').select('status, trip_instances!inner(departure_at)').eq('payment_id', paymentId);
    const byDay = Object.fromEntries(rows!.map((x) => [(x.trip_instances as unknown as { departure_at: string }).departure_at.slice(8, 10), x.status]));
    expect(byDay['07']).toBe('confirmed');
    expect(['08', '09', '10', '11'].every((d) => byDay[d] === 'cancelled_by_passenger')).toBe(true);
    expect(await cancelRemainingAsPassenger(depsAt(now), await makeUser(), paymentId)).toEqual({ ok: false, message: "This booking can't be cancelled." });
  });
});

describe('driver cancel', () => {
  it('20 h with two passengers: seat + fee each, tier free, no strike', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const a = await makeUser();
    const b = await makeUser();
    const ba = (await paid(a, inst.id)).bookings[0];
    const bb = (await paid(b, inst.id)).bookings[0];
    const seat = Number(ba.seat_price_kobo);
    const r = await cancelInstanceAsDriver(depsAt(before(20)), driver, inst.id);
    expect(r).toMatchObject({ ok: true, tier: 'free' });
    for (const bk of [ba, bb]) {
      expect(await balance('refund_payable', bk.id)).toBe(seat + FEE);
      expect(await balance('driver_payable', bk.id)).toBe(0);
      expect(await balance('platform_fees', bk.id)).toBe(0);
      expect(await status(bk.id)).toBe('cancelled_by_driver');
    }
    expect(await strikesOf(driver)).toEqual([]);
    const { data: i } = await db.from('trip_instances').select('status, cancel_reason').eq('id', inst.id).single();
    expect(i).toEqual({ status: 'cancelled', cancel_reason: 'driver' });
    // passenger notified by SMS
    const { data: sms } = await db.from('fake_outbox').select('body').eq('channel', 'sms').like('body', '%Bisi L. cancelled your ride on Thu 3 Dec 06:45%');
    expect((sms ?? []).some((s) => s.body.includes(`₦${((seat + FEE) / 100).toLocaleString('en-US')} back`))).toBe(true);
  });

  it('5 h is one strike; 30 min is a strike plus a 1,000 naira debit from driver_available', async () => {
    const d1 = await makeUser({ driver: true });
    const [i1] = await instances(await post(d1));
    await paid(await makeUser(), i1.id);
    expect(await cancelInstanceAsDriver(depsAt(before(5)), d1, i1.id)).toMatchObject({ ok: true, tier: 'strike' });
    expect((await strikesOf(d1)).map((s) => s.tier)).toEqual(['strike']);
    const { data: fee1 } = await db.from('ledger_entries').select('id').eq('driver_id', d1).eq('account', 'driver_available');
    expect(fee1).toEqual([]);

    const d2 = await makeUser({ driver: true });
    const [i2] = await instances(await post(d2));
    await paid(await makeUser(), i2.id);
    expect(await cancelInstanceAsDriver(depsAt(before(0.5)), d2, i2.id)).toMatchObject({ ok: true, tier: 'strike_and_fee' });
    expect((await strikesOf(d2)).map((s) => s.tier)).toEqual(['strike_and_fee']);
    const { data: fee2 } = await db.from('ledger_entries').select('debit_kobo, txn_id').eq('driver_id', d2).eq('account', 'driver_available');
    expect(fee2!.map((l) => Number(l.debit_kobo))).toEqual([100000]);
    const { data: txn } = await db.from('ledger_entries').select('account, debit_kobo, credit_kobo').eq('txn_id', fee2![0].txn_id);
    expect(txn!.reduce((a, l) => a + Number(l.debit_kobo) - Number(l.credit_kobo), 0)).toBe(0);
    expect(txn!.some((l) => l.account === 'platform_fees' && Number(l.credit_kobo) === 100000)).toBe(true);
  });

  it('a late cancel with no passengers costs nothing', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    expect(await cancelInstanceAsDriver(depsAt(before(0.5)), driver, inst.id)).toMatchObject({ ok: true, tier: 'free' });
    expect(await strikesOf(driver)).toEqual([]);
  });

  it('third strike in 30 days pauses the driver and hides their trips from search', async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, weekdays);
    const all = await instances(tripId);
    const days = all.filter((i) => i.departure_at >= '2026-12-07T00:00:00Z');
    for (let k = 0; k < 3; k += 1) {
      await paid(await makeUser(), days[k].id);
      const dep = new Date(days[k].departure_at);
      const r = await cancelInstanceAsDriver(depsAt(before(5, dep)), driver, days[k].id);
      expect(r.ok).toBe(true);
      const { data: prof } = await db.from('profiles').select('status').eq('id', driver).single();
      expect(prof!.status).toBe(k === 2 ? 'paused' : 'active');
    }
    const { data: notes } = await db.from('notifications').select('kind').eq('user_id', driver);
    expect((notes ?? []).filter((n) => n.kind === 'strike')).toHaveLength(3);
    expect((notes ?? []).filter((n) => n.kind === 'account_paused')).toHaveLength(1);
    const res = await searchTrips({ db, maps, now: () => NOW }, null,
      { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-10', time: '06:45' });
    expect(res.ok && res.results.filter((x) => x.tripId === tripId)).toEqual([]);
  });

  it('a passenger who half-cancelled gets seat + fee back when the driver cancels later', async () => {
    const { driver, inst, passenger, b, seat } = await single();
    await cancelBookingAsPassenger(depsAt(before(6)), passenger, b.id);
    const other = await makeUser();
    await paid(other, inst.id);
    await cancelInstanceAsDriver(depsAt(before(5)), driver, inst.id);
    expect(await balance('refund_payable', b.id)).toBe(seat + FEE);
    expect(await balance('driver_payable', b.id)).toBe(0);
    expect(await balance('platform_fees', b.id)).toBe(0);
    expect(await status(b.id)).toBe('cancelled_by_passenger');
  });

  it('a passenger who got the full seat back also gets the kept fee back when the driver cancels later (Minor 1)', async () => {
    const { driver, inst, passenger, b, seat } = await single();
    await cancelBookingAsPassenger(depsAt(before(13)), passenger, b.id);
    expect(await balance('platform_fees', b.id)).toBe(FEE);
    await cancelInstanceAsDriver(depsAt(before(5)), driver, inst.id);
    expect(await balance('refund_payable', b.id)).toBe(seat + FEE);
    expect(await balance('platform_fees', b.id)).toBe(0);
    expect(await balance('driver_payable', b.id)).toBe(0);
    expect(await strikesOf(driver)).toEqual([]); // no live passengers
  });

  it("someone else's instance, or a cancelled one, is not available", async () => {
    const { driver, inst } = await single();
    const other = await makeUser({ driver: true });
    const msg = "This ride isn't available.";
    expect(await cancelInstanceAsDriver(depsAt(before(20)), other, inst.id)).toEqual({ ok: false, message: msg });
    expect((await cancelInstanceAsDriver(depsAt(before(20)), driver, inst.id)).ok).toBe(true);
    expect(await cancelInstanceAsDriver(depsAt(before(20)), driver, inst.id)).toEqual({ ok: false, message: msg });
  });

  it('stop trip stops it and cancels every future scheduled day through the tiers', async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, weekdays);
    const all = await instances(tripId);
    const monday = all.find((i) => i.departure_at === '2026-12-07T05:45:00+00:00')!;
    const p = await makeUser();
    const { bookings } = await paid(p, monday.id, 'week');
    const now = new Date('2026-12-08T00:00:00Z');
    const future = all.filter((i) => new Date(i.departure_at) > now).length;
    const r = await stopTripAsDriver(depsAt(now), driver, tripId);
    expect(r).toEqual({ ok: true, cancelledInstances: future });
    const { data: t } = await db.from('trips').select('status').eq('id', tripId).single();
    expect(t!.status).toBe('stopped');
    expect((await strikesOf(driver)).length).toBeGreaterThan(0); // Tuesday is within 12 h
    const seat = Number(bookings[0].seat_price_kobo);
    const wed = bookings.find((x) => x.trip_instance_id === all.find((i) => i.departure_at === '2026-12-09T05:45:00+00:00')!.id)!;
    expect(await balance('refund_payable', wed.id)).toBe(seat + FEE);
    expect(await stopTripAsDriver(depsAt(now), await makeUser({ driver: true }), tripId)).toEqual({ ok: false, message: "This ride isn't available." });
  });
});

describe('removed driver', () => {
  it('anonymising a driver cancels future instances with full refunds, no strike, no fee', async () => {
    const { driver, inst, b, seat } = await single();
    const { error } = await db.rpc('anonymise_user', { p_user: driver, p_now: NOW.toISOString() });
    expect(error).toBeNull();
    const { data: i } = await db.from('trip_instances').select('status, cancel_reason').eq('id', inst.id).single();
    expect(i).toEqual({ status: 'cancelled', cancel_reason: 'driver_removed' });
    expect(await balance('refund_payable', b.id)).toBe(seat + FEE);
    expect(await balance('driver_payable', b.id)).toBe(0);
    expect(await strikesOf(driver)).toEqual([]);
    const { data: av } = await db.from('ledger_entries').select('id').eq('driver_id', driver).eq('account', 'driver_available');
    expect(av).toEqual([]);
    expect(await status(b.id)).toBe('cancelled_by_driver');
  });
});

describe('removed driver notifications', () => {
  it('deleteUserAndData notifies each passenger of the cancelled ride with the refund', async () => {
    const { driver, passenger, seat } = await single();
    const res = await deleteUserAndData(db, driver, new FakeNotifier(db), () => NOW);
    expect(res.mode).toBe('anonymised');
    const { data: n } = await db.from('notifications').select('kind, body').eq('user_id', passenger);
    expect(n).toHaveLength(1);
    expect(n![0].kind).toBe('trip_cancelled');
    expect(n![0].body).toContain(`₦${((seat + FEE) / 100).toLocaleString('en-US')} back`);
  });
});

describe('fix round: failures and ledger attribution', () => {
  it('cancel all remaining reports a real failure instead of success', async () => {
    const driver = await makeUser({ driver: true });
    const all = await instances(await post(driver, weekdays));
    const monday = all.find((i) => i.departure_at === '2026-12-07T05:45:00+00:00')!;
    const p = await makeUser();
    const { paymentId } = await paid(p, monday.id, 'week');
    const failing = new Proxy(db, {
      get: (t, k) => (k === 'rpc' ? async () => ({ data: null, error: { message: 'boom' } }) : Reflect.get(t, k).bind?.(t) ?? Reflect.get(t, k)),
    });
    const r = await cancelRemainingAsPassenger({ db: failing as unknown as typeof db, now: () => new Date('2026-12-08T00:00:00Z') }, p, paymentId);
    expect(r).toEqual({ ok: false, message: 'Something went wrong, please try again.' });
  });

  it('the late fee is not attributed to any passenger payment and balances on its own', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const { paymentId } = await paid(await makeUser(), inst.id);
    await cancelInstanceAsDriver(depsAt(before(0.5)), driver, inst.id);
    const { data: onPay } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('payment_id', paymentId);
    expect((onPay ?? []).some((l) => Number(l.debit_kobo) === 100000 || Number(l.credit_kobo) === 100000)).toBe(false);
    const { data: fee } = await db.from('ledger_entries').select('txn_id, payment_id, account, debit_kobo, credit_kobo').eq('driver_id', driver).eq('account', 'driver_available');
    expect(fee).toHaveLength(1);
    expect(fee![0].payment_id).toBeNull();
    const { data: txn } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('txn_id', fee![0].txn_id);
    expect(txn!.reduce((a, l) => a + Number(l.debit_kobo), 0)).toBe(txn!.reduce((a, l) => a + Number(l.credit_kobo), 0));
  });
});

describe('search ordering', () => {
  it('a driver with a recent strike is listed after an otherwise equal trip', async () => {
    const struck = await makeUser({ driver: true });
    const clean = await makeUser({ driver: true });
    const struckTrip = await post(struck);
    const cleanTrip = await post(clean);
    const [si] = await instances(struckTrip);
    const { error } = await db.from('driver_strikes').insert({
      driver_id: struck, instance_id: si.id, tier: 'strike', created_at: new Date(NOW.getTime() - 86_400_000).toISOString(),
    });
    expect(error).toBeNull();
    const res = await searchTrips({ db, maps, now: () => NOW }, null,
      { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-03', time: '06:45' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const order = res.results.map((x) => x.tripId).filter((t) => t === struckTrip || t === cleanTrip);
    expect(order).toEqual([cleanTrip, struckTrip]);
  });
});

describe('final review fixes', () => {
  const MIN = 60_000;
  const jobDeps = () => ({ db, notifier: new FakeNotifier(db), payments });
  async function driverAvailable(driver: string) {
    const { data } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('account', 'driver_available').eq('driver_id', driver);
    return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
  }
  async function unbalancedTxns(bookingIds: string[], driver: string) {
    const { data: a } = await db.from('ledger_entries').select('txn_id').in('booking_id', bookingIds);
    const { data: c } = await db.from('ledger_entries').select('txn_id').eq('driver_id', driver);
    const txns = [...new Set([...(a ?? []), ...(c ?? [])].map((r) => r.txn_id))];
    const { data: all } = await db.from('ledger_entries').select('txn_id, debit_kobo, credit_kobo').in('txn_id', txns);
    const sums = new Map<string, number>();
    for (const r of all ?? []) sums.set(r.txn_id, (sums.get(r.txn_id) ?? 0) + Number(r.debit_kobo) - Number(r.credit_kobo));
    return [...sums.values()].filter((v) => v !== 0).length;
  }
  async function instanceState(id: string) {
    const { data } = await db.from('trip_instances').select('status, cancel_reason').eq('id', id).single();
    return data!;
  }
  async function makeAdmin() {
    const id = await makeUser();
    await db.from('profiles').update({ is_admin: true }).eq('id', id);
    return id;
  }

  it('FI1: a half-tier cancel on a trip the driver never runs lapses, and the kept share is released to the driver', async () => {
    const { driver, inst, passenger, b, seat } = await single();
    expect(await cancelBookingAsPassenger(depsAt(before(6)), passenger, b.id)).toMatchObject({ ok: true });
    const kept = seat - Math.floor(seat / 2);
    expect(await balance('driver_payable', b.id)).toBe(kept);
    const jobAt = new Date(DEP.getTime() + 61 * MIN);
    await driverNoShowsJob.run(jobDeps(), new Date(DEP.getTime() + 59 * MIN));
    expect(await instanceState(inst.id)).toEqual({ status: 'scheduled', cancel_reason: null });
    await driverNoShowsJob.run(jobDeps(), jobAt);
    expect(await instanceState(inst.id)).toEqual({ status: 'cancelled', cancel_reason: 'lapsed' });
    expect(await status(b.id)).toBe('cancelled_by_passenger');
    await releaseJob.run(jobDeps(), new Date(jobAt.getTime() + 119 * MIN));
    expect(await balance('driver_payable', b.id)).toBe(kept);
    await releaseJob.run(jobDeps(), new Date(jobAt.getTime() + 120 * MIN));
    expect(await balance('driver_payable', b.id)).toBe(0);
    expect(await driverAvailable(driver)).toBe(kept);
    expect(await balance('refund_payable', b.id)).toBe(seat - kept);
    expect(await strikesOf(driver)).toEqual([]);
    expect(await unbalancedTxns([b.id], driver)).toBe(0);
    const { data: n } = await db.from('notifications').select('kind').eq('user_id', driver).in('kind', ['strike', 'account_paused']);
    expect(n).toEqual([]);
  });

  it('M-A: a passenger cannot cancel after departure', async () => {
    const { passenger, b, seat } = await single();
    expect(await cancelBookingAsPassenger(depsAt(new Date(DEP.getTime() + MIN)), passenger, b.id))
      .toEqual({ ok: false, message: "This booking can't be cancelled." });
    expect(await status(b.id)).toBe('confirmed');
    expect(await balance('driver_payable', b.id)).toBe(seat);
    expect(await balance('refund_payable', b.id)).toBe(0);
  });

  it("FI2: the third strike pauses the driver and cancels their other booked instances with full refunds, no extra strike", async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, weekdays);
    const days = (await instances(tripId)).filter((i) => i.departure_at >= '2026-12-07T00:00:00Z');
    for (let k = 0; k < 3; k += 1) await paid(await makeUser(), days[k].id);
    const later = await makeUser();
    const { bookings: [lb] } = await paid(later, days[3].id);
    for (let k = 0; k < 3; k += 1) {
      const r = await cancelInstanceAsDriver(depsAt(before(5, new Date(days[k].departure_at))), driver, days[k].id);
      expect(r.ok).toBe(true);
    }
    const { data: prof } = await db.from('profiles').select('status').eq('id', driver).single();
    expect(prof!.status).toBe('paused');
    expect(await instanceState(days[3].id)).toEqual({ status: 'cancelled', cancel_reason: 'driver_paused' });
    expect(await instanceState(days[4].id)).toEqual({ status: 'scheduled', cancel_reason: null }); // nobody booked
    expect(await status(lb.id)).toBe('cancelled_by_driver');
    expect(await balance('refund_payable', lb.id)).toBe(Number(lb.seat_price_kobo) + FEE);
    expect(await balance('driver_payable', lb.id)).toBe(0);
    expect(await strikesOf(driver)).toHaveLength(3);
    const { data: n } = await db.from('notifications').select('kind, body').eq('user_id', later);
    expect(n!.filter((x) => x.kind === 'trip_cancelled')).toHaveLength(1);
    expect(n!.find((x) => x.kind === 'trip_cancelled')!.body).toContain('back');
  });

  it('FI2: an admin pause cancels every booked scheduled instance (past departure too) with full refunds and notifies', async () => {
    const admin = await makeAdmin();
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, weekdays);
    const days = (await instances(tripId)).filter((i) => i.departure_at >= '2026-12-07T00:00:00Z');
    const p1 = await makeUser();
    const p2 = await makeUser();
    const { bookings: [b1] } = await paid(p1, days[0].id);
    const { bookings: [b2] } = await paid(p2, days[1].id);
    const now = new Date(new Date(days[0].departure_at).getTime() + 10 * MIN); // day 0 departed, never started
    expect(await setUserStatus({ db, notifier: new FakeNotifier(db), now: () => now }, admin, driver, 'pause', 'review')).toEqual({ ok: true });
    for (const d of [days[0], days[1]]) expect(await instanceState(d.id)).toEqual({ status: 'cancelled', cancel_reason: 'driver_paused' });
    expect(await instanceState(days[2].id)).toEqual({ status: 'scheduled', cancel_reason: null });
    for (const b of [b1, b2]) {
      expect(await status(b.id)).toBe('cancelled_by_driver');
      expect(await balance('refund_payable', b.id)).toBe(Number(b.seat_price_kobo) + FEE);
    }
    expect(await strikesOf(driver)).toEqual([]);
    expect(await unbalancedTxns([b1.id, b2.id], driver)).toBe(0);
    for (const p of [p1, p2]) {
      const { data: n } = await db.from('notifications').select('kind').eq('user_id', p).eq('kind', 'trip_cancelled');
      expect(n).toHaveLength(1);
    }
  });

  it('FI2: removing a driver also cancels a scheduled instance already past departure', async () => {
    const { driver, inst, b, seat } = await single();
    const { error } = await db.rpc('anonymise_user', { p_user: driver, p_now: new Date(DEP.getTime() + 10 * MIN).toISOString() });
    expect(error).toBeNull();
    expect(await instanceState(inst.id)).toEqual({ status: 'cancelled', cancel_reason: 'driver_removed' });
    expect(await balance('refund_payable', b.id)).toBe(seat + FEE);
    expect(await strikesOf(driver)).toEqual([]);
  });

  it("Minor 6: anonymising a user deletes their notifications", async () => {
    const { driver, inst } = await single();
    await cancelInstanceAsDriver(depsAt(before(5)), driver, inst.id); // a strike notification for the driver
    const { data: n0 } = await db.from('notifications').select('id').eq('user_id', driver);
    expect(n0!.length).toBeGreaterThan(0);
    const { error } = await db.rpc('anonymise_user', { p_user: driver, p_now: NOW.toISOString() });
    expect(error).toBeNull();
    const { data: n1 } = await db.from('notifications').select('id').eq('user_id', driver);
    expect(n1).toEqual([]);
  });
});
