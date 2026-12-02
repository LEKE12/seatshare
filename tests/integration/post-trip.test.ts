import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import type { MapsProvider } from '@/features/maps/provider';
import { generateInstances, postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { canPostTrips, listDriverTrips } from '@/features/trips/queries';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const maps = new FakeMapsProvider();
const NOW = new Date('2026-12-02T09:00:00Z'); // Wed 2026-12-02 10:00 Lagos
const deps = { db, maps, now: () => NOW };

async function makeUser(opts: { gender?: 'male' | 'female'; approved?: boolean; seats?: number; status?: 'active' | 'paused' } = {}): Promise<string> {
  const { gender = 'female', approved = true, seats = 4, status = 'active' } = opts;
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Okafor', date_of_birth: '1990-01-01', gender, verification_status: 'verified', status,
  }).eq('id', data.user.id);
  if (e) throw e;
  if (approved) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `T${randomInt(100000, 999999)}XY`, make: 'Toyota', model: 'Corolla', seats,
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

const base: NewTripInput = {
  kind: 'repeating', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45', daysOfWeek: [1, 2, 3, 4, 5],
  startDate: '2026-12-02', endDate: null, seatsOffered: 3, ratePerKmKobo: 4000,
  womenOnly: false, noSmoking: false, hasAc: false, quietRide: false,
};

afterEach(async () => {
  for (const id of created.splice(0)) {
    await db.from('driver_applications').delete().eq('user_id', id);
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) throw new Error(`cleanup failed for ${id}: ${error.message}`);
  }
});

async function expectRejected(driver: string, patch: Partial<NewTripInput>, message: string, d = deps) {
  const r = await postTrip(d, driver, { ...base, ...patch });
  expect(r).toEqual({ ok: false, message });
}

describe('postTrip', () => {
  it('posts a repeating trip with stops and weekday instances, idempotently', async () => {
    const driver = await makeUser();
    const r = await postTrip(deps, driver, base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { data: stops } = await db.from('trip_stops').select('*').eq('trip_id', r.tripId).order('position');
    expect(stops).toHaveLength(3);
    expect(stops![0].km_from_start_m).toBe(0);
    expect(stops![0].minutes_from_start).toBe(0);
    expect(stops![1].km_from_start_m).toBeGreaterThan(0);
    expect(stops![2].km_from_start_m).toBeGreaterThan(stops![1].km_from_start_m);
    expect(stops![0].name).toBe('Gbagada Phase 2');
    const { data: inst } = await db.from('trip_instances').select('departure_at, seats_offered').eq('trip_id', r.tripId);
    // Wed 2026-12-02 .. Tue 2027-01-05 (35 days): 24 weekdays after the 06:45 departure today has passed
    expect(inst).toHaveLength(24);
    expect(inst!.every((i) => i.seats_offered === 3)).toBe(true);
    expect(await generateInstances(db, NOW, { tripId: r.tripId })).toBe(0);
    // later date adds the newly in-window days only
    const added = await generateInstances(db, new Date('2026-12-09T09:00:00Z'), { tripId: r.tripId });
    expect(added).toBe(5);
    const { count } = await db.from('trip_instances').select('*', { count: 'exact', head: true }).eq('trip_id', r.tripId);
    expect(count).toBe(29);
  });

  it('lists the driver trips and reports posting eligibility', async () => {
    const driver = await makeUser({ seats: 5 });
    await postTrip(deps, driver, base);
    const trips = await listDriverTrips(db, driver, NOW);
    expect(trips).toHaveLength(1);
    expect(trips[0].stops.map((s) => s.name)).toEqual(['Gbagada Phase 2', 'Yaba (Sabo)', 'Marina (CMS)']);
    expect(trips[0].nextDepartureAt).toBe('2026-12-03T05:45:00.000Z');
    expect(await canPostTrips(db, driver)).toEqual({ ok: true, vehicleSeats: 5, gender: 'female' });
    const nobody = await makeUser({ approved: false });
    expect(await canPostTrips(db, nobody)).toEqual({ ok: false, message: 'Only approved drivers can post trips.' });
  });

  it('accepts a one-off later today', async () => {
    const driver = await makeUser();
    const r = await postTrip(deps, driver, { ...base, kind: 'one_off', oneOffDate: '2026-12-02', departureTime: '18:30', daysOfWeek: undefined, startDate: undefined });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { count } = await db.from('trip_instances').select('*', { count: 'exact', head: true }).eq('trip_id', r.tripId);
    expect(count).toBe(1);
  });

  it('posts a one-off trip', async () => {
    const driver = await makeUser();
    const r = await postTrip(deps, driver, { ...base, kind: 'one_off', oneOffDate: '2026-12-05', daysOfWeek: undefined, startDate: undefined });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { data } = await db.from('trip_instances').select('departure_at').eq('trip_id', r.tripId);
    expect(data!.map((d) => new Date(d.departure_at).toISOString())).toEqual(['2026-12-05T05:45:00.000Z']);
  });

  it('rejects with exact messages', async () => {
    const driver = await makeUser();
    const male = await makeUser({ gender: 'male' });
    const nonApproved = await makeUser({ approved: false });
    await expectRejected(nonApproved, {}, 'Only approved drivers can post trips.');
    const paused = await makeUser({ status: 'paused' });
    await expectRejected(paused, {}, 'Only approved drivers can post trips.');
    await expectRejected(driver, { placeIds: ['yaba'] }, 'Choose 2 to 6 different stops.');
    await expectRejected(driver, { placeIds: ['yaba', 'yaba'] }, 'Choose 2 to 6 different stops.');
    await expectRejected(driver, { placeIds: ['yaba', 'nowhere'] }, 'Choose 2 to 6 different stops.');
    await expectRejected(driver, { departureTime: '25:00' }, 'Enter a departure time like 06:45.');
    await expectRejected(driver, { departureTime: '6:45' }, 'Enter a departure time like 06:45.');
    await expectRejected(driver, { kind: 'one_off', oneOffDate: '2026-12-01' }, 'Choose a date within the next 60 days.');
    await expectRejected(driver, { kind: 'one_off', oneOffDate: '2027-02-02' }, 'Choose a date within the next 60 days.');
    await expectRejected(driver, { kind: 'one_off', oneOffDate: '2026-02-30' }, 'Choose a date within the next 60 days.');
    // NOW is 10:00 Lagos on 2026-12-02: 06:45 today has passed, 18:30 has not
    await expectRejected(driver, { kind: 'one_off', oneOffDate: '2026-12-02', departureTime: '06:45' }, 'Choose a departure time later today.');
    await expectRejected(driver, { daysOfWeek: [] }, 'Choose at least one day.');
    await expectRejected(driver, { daysOfWeek: [0, 8] }, 'Choose at least one day.');
    await expectRejected(driver, { startDate: '2026-12-01' }, 'Choose a start date from today onwards.');
    await expectRejected(driver, { endDate: '2026-12-01' }, 'End date must be after the start date.');
    await expectRejected(driver, { seatsOffered: 4 }, 'You can offer at most 3 seats.');
    await expectRejected(driver, { seatsOffered: 0 }, 'You can offer at most 3 seats.');
    await expectRejected(driver, { ratePerKmKobo: 4900 }, 'Price must be between ₦28 and ₦48 per km.');
    await expectRejected(driver, { ratePerKmKobo: 2700 }, 'Price must be between ₦28 and ₦48 per km.');
    await expectRejected(male, { womenOnly: true }, 'Only women drivers can offer women-only rides.');
    const { count } = await db.from('trips').select('*', { count: 'exact', head: true }).in('driver_id', [driver, male, nonApproved, paused]);
    expect(count).toBe(0);
  });

  it('leaves no trip when routing throws', async () => {
    const driver = await makeUser();
    const broken: MapsProvider = {
      name: 'broken',
      searchPlaces: (q) => maps.searchPlaces(q),
      getPlace: (id) => maps.getPlace(id),
      route: async () => { throw new Error('maps down'); },
    };
    const r = await postTrip({ ...deps, maps: broken }, driver, base);
    expect(r.ok).toBe(false);
    const { count } = await db.from('trips').select('*', { count: 'exact', head: true }).eq('driver_id', driver);
    expect(count).toBe(0);
  });

  it('leaves no trip when the database fails midway (post_trip is atomic)', async () => {
    const driver = await makeUser();
    const payload = {
      trip: {
        driver_id: driver, kind: 'repeating', departure_time: '06:45', days_of_week: [1], start_date: '2026-12-02', end_date: null,
        seats_offered: 3, rate_per_km_kobo: 4000, women_only: false, no_smoking: false, has_ac: false, quiet_ride: false,
      },
      stops: [
        { position: 0, place_id: 'a', name: 'A', lat: 6.5, lng: 3.3, km_from_start_m: 0, minutes_from_start: 0 },
        { position: 0, place_id: 'b', name: 'B', lat: 6.6, lng: 3.4, km_from_start_m: 1000, minutes_from_start: 3 }, // duplicate position
      ],
      instances: ['2026-12-03T05:45:00Z'],
    };
    const { error } = await db.rpc('post_trip', { payload });
    expect(error).not.toBeNull();
    const { count } = await db.from('trips').select('*', { count: 'exact', head: true }).eq('driver_id', driver);
    expect(count).toBe(0);
  });
});
