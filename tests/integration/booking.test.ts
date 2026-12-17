import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { busSavingKobo } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { quoteBooking, type BookingPeriod } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { searchTrips } from '@/features/search/search';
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
const deps = depsAt(NOW);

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

afterEach(async () => {
  for (const id of created.splice(0)) {
    await deleteUserAndData(db, id, new FakeNotifier(db));
  }
});

describe('day booking', () => {
  it('creates an initialized payment and one pending booking holding the seat for 15 minutes', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    const q = await quote(p, inst.id);
    expect(q.lines).toHaveLength(1);
    const r = await book(p, inst.id);
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.reference).toMatch(/^ss_[0-9a-f]{24}$/);
    expect(r.authorizationUrl).toBe(`http://localhost:3000/dev/pay/${r.reference}`);
    const { data: pay } = await db.from('payments').select('*').eq('reference', r.reference).single();
    expect(pay).toMatchObject({ status: 'initialized', passenger_id: p, provider: 'fake', amount_kobo: q.lines[0].seatPriceKobo + 10000 });
    expect(q.totalKobo).toBe(pay!.amount_kobo);
    const rows = await bookings(inst.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'pending_payment', passenger_id: p, payment_id: pay!.id, booking_fee_kobo: 10000, pickup_position: 0, dropoff_position: 2 });
    expect(new Date(rows[0].hold_expires_at).getTime()).toBe(NOW.getTime() + 15 * MIN);
  });

  it('lowers seats_left in search while held, and frees it when the hold lapses', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    expect((await book(p, inst.id)).ok).toBe(true);
    const seats = async (now: Date) => {
      const r = await searchTrips({ db, maps, now: () => now }, null, { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-03' });
      if (!r.ok) throw new Error(r.message);
      return r.results[0].seatsLeft;
    };
    expect(await seats(NOW)).toBe(2);
    expect(await seats(new Date(NOW.getTime() + 16 * MIN))).toBe(3);
  });

  it('rejects a price that does not match, by even 1 kobo', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    const q = await quote(p, inst.id);
    for (const delta of [1, -1]) {
      expect(await startBooking(deps, p, { ...req(inst.id), expectedTotalKobo: q.totalKobo + delta }))
        .toEqual({ ok: false, message: 'Prices or seats changed. Please review again.' });
    }
    expect(await bookings(inst.id)).toHaveLength(0);
  });

  it('rejects booking twice, own trips, unverified passengers and invisible women-only rides', async () => {
    const driver = await makeUser({ driver: true, gender: 'male' });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    expect((await book(p, inst.id)).ok).toBe(true);
    expect(await book(p, inst.id)).toEqual({ ok: false, message: 'You already have a seat on this ride.' });
    expect(await quoteBooking(deps, driver, req(inst.id))).toEqual({ ok: false, message: "You can't book your own trip." });
    const unverified = await makeUser({ verified: false });
    expect(await quoteBooking(deps, unverified, req(inst.id))).toEqual({ ok: false, message: 'Verify your identity to book.' });
    const womenDriver = await makeUser({ driver: true, gender: 'female' });
    const [wInst] = await instances(await post(womenDriver, { ...oneOff, womenOnly: true }));
    const man = await makeUser({ gender: 'male' });
    expect(await quoteBooking(deps, man, req(wInst.id))).toEqual({ ok: false, message: "This ride isn't available." });
    expect(await quoteBooking(deps, p, req('00000000-0000-0000-0000-000000000000'))).toEqual({ ok: false, message: "This ride isn't available." });
  });

  it('does not offer a ride once it has departed, and the hold function still guards the race', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    const late = new Date(new Date(inst.departure_at).getTime() + MIN);
    // after departure the ride is not listed or bookable, even from a later stop
    for (const pos of [0, 1]) expect(await book(p, inst.id, 'day', late, pos)).toEqual({ ok: false, message: "This ride isn't available." });
    const r = await searchTrips({ db, maps, now: () => late }, null, { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-03' });
    expect(r).toMatchObject({ ok: true, results: [], outcome: 'none' });
    // race path: a quote taken before departure, then the hold is requested after it
    const q = await quote(p, inst.id);
    const { error } = await db.rpc('create_booking_hold', {
      p_reference: 'ss_departedrace000000000', p_passenger: p, p_provider: 'fake', p_now: late.toISOString(), p_hold_minutes: 15,
      p_items: [{ instance_id: inst.id, pickup_position: 0, dropoff_position: 2, segment_m: q.segmentM,
        seat_price_kobo: q.lines[0].seatPriceKobo, booking_fee_kobo: 10000 }],
    });
    expect(error?.message).toBe('DEPARTED');
    expect(await bookings(inst.id)).toHaveLength(0);
  });

  it('lets a passenger re-book after their own hold lapsed, leaving others untouched', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const a = await makeUser();
    const other = await makeUser();
    expect((await book(a, inst.id)).ok).toBe(true);
    expect((await book(other, inst.id)).ok).toBe(true);
    const later = new Date(NOW.getTime() + 16 * MIN);
    const again = await book(a, inst.id, 'day', later);
    expect(again.ok).toBe(true);
    const mine = (await bookings(inst.id)).filter((x) => x.passenger_id === a).sort((x, y) => x.hold_expires_at.localeCompare(y.hold_expires_at));
    expect(mine.map((x) => x.status)).toEqual(['expired', 'pending_payment']);
    expect(new Date(mine[1].hold_expires_at).getTime()).toBe(later.getTime() + 15 * MIN);
    const theirs = (await bookings(inst.id)).filter((x) => x.passenger_id === other);
    expect(theirs.map((x) => x.status)).toEqual(['pending_payment']);
    expect(new Date(theirs[0].hold_expires_at).getTime()).toBe(NOW.getTime() + 15 * MIN);
  });

  it('lets another passenger take the seat once a hold has expired', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver, { ...oneOff, seatsOffered: 1 }));
    const a = await makeUser();
    const b = await makeUser();
    expect((await book(a, inst.id)).ok).toBe(true);
    expect(await book(b, inst.id, 'day', new Date(NOW.getTime() + 14 * MIN))).toEqual({ ok: false, message: 'This ride just filled up.' });
    expect((await book(b, inst.id, 'day', new Date(NOW.getTime() + 16 * MIN))).ok).toBe(true);
  });

  it('races two passengers for the last seat: exactly one wins', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver, { ...oneOff, seatsOffered: 1 }));
    const a = await makeUser();
    const b = await makeUser();
    const [qa, qb] = [await quote(a, inst.id), await quote(b, inst.id)];
    const results = await Promise.all([
      startBooking(deps, a, { ...req(inst.id), expectedTotalKobo: qa.totalKobo }),
      startBooking(deps, b, { ...req(inst.id), expectedTotalKobo: qb.totalKobo }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, message: 'This ride just filled up.' }]);
    expect(await bookings(inst.id)).toHaveLength(1);
  });
});

describe('week and month bookings', () => {
  // 2026-12-07 is a Monday
  async function weekdayTrip() {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, weekdays);
    const all = await instances(tripId);
    const monday = all.find((i) => i.departure_at === '2026-12-07T05:45:00+00:00')!;
    return { all, monday };
  }

  it('week from Monday books the 5 weekday rides, charging seat + fee for each', async () => {
    const { monday } = await weekdayTrip();
    const p = await makeUser();
    const q = await quote(p, monday.id, 'week');
    expect(q.lines).toHaveLength(5);
    expect(q.skipped).toEqual([]);
    expect(q.totalKobo).toBe(5 * (q.lines[0].seatPriceKobo + 10000));
    const perLine = busSavingKobo(q.segmentM, q.lines[0].seatPriceKobo, 10000, await getPricingSettings(db));
    expect(perLine).not.toBeNull();
    expect(q.busSavingKobo).toBe(perLine! * 5);
    const r = await book(p, monday.id, 'week');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { data: pay } = await db.from('payments').select('id, amount_kobo').eq('reference', r.reference).single();
    expect(pay!.amount_kobo).toBe(q.totalKobo);
    const { data: rows } = await db.from('bookings').select('status').eq('payment_id', pay!.id);
    expect(rows).toHaveLength(5);
    expect(rows!.every((x) => x.status === 'pending_payment')).toBe(true);
  });

  it('month covers every scheduled ride in the next 30 days', async () => {
    const { all, monday } = await weekdayTrip();
    const p = await makeUser();
    const q = await quote(p, monday.id, 'month');
    const end = new Date(monday.departure_at).getTime() + 30 * 86_400_000;
    const expected = all.filter((i) => new Date(i.departure_at) >= new Date(monday.departure_at) && new Date(i.departure_at).getTime() < end);
    expect(q.lines).toHaveLength(expected.length);
    expect(q.lines).toHaveLength(22);
  });

  it('skips full and already-booked days without charging them', async () => {
    const { all, monday } = await weekdayTrip();
    const [, tue, wed] = all.filter((i) => i.departure_at >= monday.departure_at);
    await db.from('trip_instances').update({ seats_offered: 1 }).eq('id', tue.id);
    const other = await makeUser();
    expect((await book(other, tue.id)).ok).toBe(true); // fills Tuesday
    const p = await makeUser();
    expect((await book(p, wed.id)).ok).toBe(true); // p already on Wednesday
    const q = await quote(p, monday.id, 'week');
    expect(q.lines).toHaveLength(3);
    expect(q.skipped.map((s) => s.reason).sort()).toEqual(['already_booked', 'full']);
    expect(q.totalKobo).toBe(3 * (q.lines[0].seatPriceKobo + 10000));
    const r = await book(p, monday.id, 'week');
    expect(r.ok).toBe(true);
    expect((await bookings(tue.id)).filter((b) => b.passenger_id === p)).toHaveLength(0);
  });

  it('says so when no seats are left in the period', async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver, { ...oneOff, seatsOffered: 1 }));
    expect((await book(await makeUser(), inst.id)).ok).toBe(true);
    expect(await quoteBooking(deps, await makeUser(), req(inst.id, 'week')))
      .toEqual({ ok: false, message: 'There are no seats left in that period.' });
  });
});
