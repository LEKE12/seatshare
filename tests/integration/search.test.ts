import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { busSavingKobo, seatPriceKobo } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { getInstanceDetail, searchTrips, type SearchInput } from '@/features/search/search';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const maps = new FakeMapsProvider();
const NOW = new Date('2026-12-02T09:00:00Z');
const deps = { db, maps, now: () => NOW };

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

const base: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: true, hasAc: true, quietRide: false,
};
const q: SearchInput = { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-03' };

async function post(driver: string, patch: Partial<NewTripInput> = {}): Promise<string> {
  const r = await postTrip(deps, driver, { ...base, ...patch });
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
async function find(viewer: string | null, input: Partial<SearchInput> = {}) {
  const r = await searchTrips(deps, viewer, { ...q, ...input });
  if (!r.ok) throw new Error(r.message);
  return r.results;
}

afterEach(async () => {
  for (const id of created.splice(0)) {
    await deleteUserAndData(db, id, new FakeNotifier(db));
  }
});

describe('searchTrips outcome', () => {
  const outcomeOf = async () => {
    const r = await searchTrips(deps, null, q);
    if (!r.ok) throw new Error(r.message);
    return r;
  };
  it('is none when no instance matches', async () => {
    const r = await outcomeOf();
    expect(r.outcome).toBe('none');
    expect(r.results).toEqual([]);
  });
  it('is found when a ride has seats, and returns the place coordinates', async () => {
    await post(await makeUser({ driver: true }));
    const r = await outcomeOf();
    expect(r.outcome).toBe('found');
    expect(r.results).toHaveLength(1);
    expect(r.from).toEqual({ lat: expect.any(Number), lng: expect.any(Number) });
    expect(r.to).toEqual({ lat: expect.any(Number), lng: expect.any(Number) });
  });
  it('is full when rows come back but every seat is booked', async () => {
    const tripId = await post(await makeUser({ driver: true }));
    const { error } = await db.from('trip_instances').update({ seats_offered: 0 }).eq('trip_id', tripId);
    if (error) throw error;
    const r = await outcomeOf();
    expect(r.results).toEqual([]);
    expect(r.outcome).toBe('full');
  });
});

describe('searchTrips', () => {
  it('finds a trip with names, price, flags and driver details', async () => {
    const driver = await makeUser({ gender: 'male', driver: true });
    const tripId = await post(driver);
    const results = await find(null, { time: '06:45' });
    expect(results).toHaveLength(1);
    const r = results[0];
    const { data: stops } = await db.from('trip_stops').select('km_from_start_m').eq('trip_id', tripId).order('position');
    const segment = stops![2].km_from_start_m - stops![0].km_from_start_m;
    expect(r.pickupName).toBe('Gbagada Phase 2');
    expect(r.dropoffName).toBe('Marina (CMS)');
    expect(r.seatPriceKobo).toBe(seatPriceKobo(segment, 4000, await getPricingSettings(db)));
    expect(r.bookingFeeKobo).toBe(10000);
    expect(r.busSavingKobo).toBe(busSavingKobo(segment, r.seatPriceKobo, r.bookingFeeKobo, await getPricingSettings(db)));
    expect(typeof r.busSavingKobo).toBe('number');
    expect(r.driverName).toBe('Tunde B.');
    expect(r.car).toBe('Toyota Corolla, silver');
    expect(r.seatsLeft).toBe(3);
    expect(r.flags).toEqual(['No smoking', 'AC']);
    expect(r.womenOnly).toBe(false);
    expect(r.rating).toEqual({ avg: null, trips: 0 });
    expect(r.pickupAt.toISOString()).toBe('2026-12-03T05:45:00.000Z');
  });

  it('is directional, prices the shorter segment, and honours time windows', async () => {
    const driver = await makeUser({ driver: true });
    await post(driver);
    expect(await find(null, { fromPlaceId: 'marina', toPlaceId: 'gbagada-2' })).toEqual([]);
    const [full] = await find(null);
    const [short] = await find(null, { fromPlaceId: 'yaba' });
    expect(short.pickupName).toBe('Yaba (Sabo)');
    expect(short.seatPriceKobo).toBeLessThan(full.seatPriceKobo);
    expect(await find(null, { time: '09:00' })).toEqual([]);
    expect(await find(null, { time: '08:15' })).toHaveLength(1); // +90 inclusive
    expect(await find(null, { date: '2026-12-04' })).toEqual([]);
  });

  it('finds nothing when no stop is near the pickup', async () => {
    const driver = await makeUser({ driver: true });
    await post(driver);
    expect(await find(null, { fromPlaceId: 'oshodi' })).toEqual([]);
  });

  it('applies women-only rules', async () => {
    const driver = await makeUser({ driver: true });
    await post(driver, { womenOnly: true });
    const man = await makeUser({ gender: 'male' });
    const woman = await makeUser({ gender: 'female' });
    const unverifiedWoman = await makeUser({ gender: 'female', verified: false });
    expect(await find(null)).toEqual([]);
    expect(await find(man)).toEqual([]);
    expect(await find(unverifiedWoman)).toEqual([]);
    const seen = await find(woman);
    expect(seen).toHaveLength(1);
    expect(seen[0].womenOnly).toBe(true);
    expect(seen[0].flags[0]).toBe('Women only');
    expect(await getInstanceDetail(deps, null, seen[0].instanceId, 0, 2)).toBeNull();
    expect(await getInstanceDetail(deps, man, seen[0].instanceId, 0, 2)).toBeNull();
    const detail = await getInstanceDetail(deps, woman, seen[0].instanceId, 0, 2);
    expect(detail?.result.instanceId).toBe(seen[0].instanceId);
    expect(detail?.stops.map((s) => s.name)).toEqual(['Gbagada Phase 2', 'Yaba (Sabo)', 'Marina (CMS)']);
  });

  it('womenDriversOnly filters male drivers for verified women and is ignored for men', async () => {
    const male = await makeUser({ gender: 'male', driver: true });
    const female = await makeUser({ gender: 'female', driver: true });
    await post(male);
    await post(female);
    const woman = await makeUser({ gender: 'female' });
    const man = await makeUser({ gender: 'male' });
    expect(await find(woman)).toHaveLength(2);
    expect(await find(woman, { womenDriversOnly: true })).toHaveLength(1);
    expect(await find(man, { womenDriversOnly: true })).toHaveLength(2);
    expect(await find(null, { womenDriversOnly: true })).toHaveLength(2);
  });

  it('hides own, stopped and cancelled trips', async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver);
    expect(await find(driver)).toEqual([]);
    const [r] = await find(null);
    await db.from('trip_instances').update({ status: 'cancelled' }).eq('id', r.instanceId);
    expect(await find(null)).toEqual([]);
    await db.from('trip_instances').update({ status: 'scheduled' }).eq('id', r.instanceId);
    expect(await find(null)).toHaveLength(1);
    await db.from('trips').update({ status: 'stopped' }).eq('id', tripId);
    expect(await find(null)).toEqual([]);
  });

  it('validates input', async () => {
    const bad = (i: Partial<SearchInput>) => searchTrips(deps, null, { ...q, ...i });
    expect(await bad({ fromPlaceId: 'nowhere' })).toEqual({ ok: false, message: 'Choose places from the list.' });
    expect(await bad({ toPlaceId: 'nowhere' })).toEqual({ ok: false, message: 'Choose places from the list.' });
    for (const i of [{ date: '2026-02-30' }, { date: 'x' }, { time: '25:00' }, { time: '9am' }]) {
      expect(await bad(i)).toEqual({ ok: false, message: 'Enter a valid date and time.' });
    }
  });
});
