import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { getInstanceDetail, searchTrips, type SearchInput } from '@/features/search/search';
import { listMyBookings } from '@/features/booking/my-bookings';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const maps = new FakeMapsProvider();
const payments = new FakePaymentProvider(db);
const NOW = new Date('2026-12-02T09:00:00Z');
const deps = { db, maps, now: () => NOW };
const users: string[] = [];
const companies: string[] = [];

async function makeUser(opts: { driver?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  await db.from('profiles').update({
    first_name: 'Bisi', last_name: 'Lawal', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id).throwOnError();
  if (opts.driver) {
    await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `T${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
    }).throwOnError();
  }
  return data.user.id;
}
async function makeCompany(name = 'Acme Ltd'): Promise<string> {
  const { data } = await db.from('companies').insert({ name, billing_mode: 'invoice', monthly_fee_kobo: 0 }).select('id').single().throwOnError();
  companies.push(data!.id);
  await db.from('company_subsidy_rules').insert({ company_id: data!.id, kind: 'none' }).throwOnError();
  return data!.id;
}
const join = (company: string, user: string) =>
  db.from('company_members').insert({ company_id: company, user_id: user, role: 'staff', joined_via: 'admin' }).throwOnError();

const base: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: true, hasAc: true, quietRide: false,
};
const q: SearchInput = { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-03' };
async function post(driver: string, visibility: NewTripInput['visibility']): Promise<string> {
  const r = await postTrip(deps, driver, { ...base, visibility });
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
async function find(viewer: string | null, input: Partial<SearchInput> = {}) {
  const r = await searchTrips(deps, viewer, { ...q, ...input });
  if (!r.ok) throw new Error(r.message);
  return r.results;
}
async function firstInstance(tripId: string): Promise<string> {
  const { data } = await db.from('trip_instances').select('id').eq('trip_id', tripId).order('departure_at').limit(1).single();
  return data!.id;
}
const request = (instanceId: string) => ({ instanceId, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const });

afterAll(async () => {
  for (const id of companies) await db.from('company_members').delete().eq('company_id', id);
  for (const id of users.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
  for (const id of companies.splice(0)) {
    await db.from('company_subsidy_rules').delete().eq('company_id', id);
    await db.from('companies').delete().eq('id', id);
  }
});

describe('posting group trips', () => {
  it('stores the driver\'s company on a group trip', async () => {
    const acme = await makeCompany();
    const bisi = await makeUser({ driver: true });
    await join(acme, bisi);
    const tripId = await post(bisi, 'group');
    const { data } = await db.from('trips').select('visibility, company_id').eq('id', tripId).single();
    expect(data).toEqual({ visibility: 'group', company_id: acme });
  });

  it('keeps a public trip free of any company', async () => {
    const acme = await makeCompany();
    const bisi = await makeUser({ driver: true });
    await join(acme, bisi);
    const { data } = await db.from('trips').select('visibility, company_id').eq('id', await post(bisi, 'public')).single();
    expect(data).toEqual({ visibility: 'public', company_id: null });
  });

  it('refuses a non-member posting a company trip', async () => {
    const driver = await makeUser({ driver: true });
    const r = await postTrip(deps, driver, { ...base, visibility: 'group' });
    expect(r).toEqual({ ok: false, message: 'Only company members can post company trips.' });
    const { error } = await db.rpc('post_trip', { payload: { trip: { driver_id: driver, visibility: 'both', company_id: await makeCompany() }, stops: [], instances: [] } });
    expect(error?.message).toBe('NOT_MEMBER');
  });
});

describe('group trip visibility', () => {
  it('shows a group trip to staff with the company name, hides it from others, shows both to all', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const staff = await makeUser();
    const outsider = await makeUser();
    await join(acme, driver);
    await join(acme, staff);
    const groupTrip = await post(driver, 'group');

    const forStaff = await find(staff);
    expect(forStaff.map((r) => r.tripId)).toContain(groupTrip);
    const row = forStaff.find((r) => r.tripId === groupTrip)!;
    expect(row.companyName).toBe('Acme Ltd');
    expect(row.visibility).toBe('group');
    expect(row.bookingFeeKobo).toBe(0);
    expect((await find(outsider)).map((r) => r.tripId)).not.toContain(groupTrip);
    expect((await find(null)).map((r) => r.tripId)).not.toContain(groupTrip);

    const bothTrip = await post(driver, 'both');
    const ids = (r: { tripId: string }[]) => r.map((x) => x.tripId);
    expect(ids(await find(outsider))).toContain(bothTrip);
    expect(ids(await find(null))).toContain(bothTrip);
    const asOutsider = (await find(outsider)).find((r) => r.tripId === bothTrip)!;
    expect(asOutsider.companyName).toBeNull();
    expect(asOutsider.bookingFeeKobo).toBe(10000);
    expect((await find(staff)).find((r) => r.tripId === bothTrip)!.companyName).toBe('Acme Ltd');
  });

  it('"company trips only" hides public trips for a member', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const staff = await makeUser();
    const publicDriver = await makeUser({ driver: true });
    await join(acme, driver);
    await join(acme, staff);
    const g = await post(driver, 'group');
    const p = await post(publicDriver, 'public');
    const all = (await find(staff)).map((r) => r.tripId);
    expect(all).toEqual(expect.arrayContaining([g, p]));
    const only = (await find(staff, { companyOnly: true })).map((r) => r.tripId);
    expect(only).toContain(g);
    expect(only).not.toContain(p);
  });

  it('refuses the instance page and the hold to a non-member of a group trip', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const outsider = await makeUser();
    await join(acme, driver);
    const inst = await firstInstance(await post(driver, 'group'));
    expect(await getInstanceDetail({ db, now: () => NOW }, outsider, inst, 0, 2)).toBeNull();
    const quoted = await quoteBooking({ db, now: () => NOW }, outsider, request(inst));
    expect(quoted).toEqual({ ok: false, message: "This ride isn't available." });
    const { error } = await db.rpc('create_booking_hold', {
      p_reference: `ss_${randomInt(1e9)}`, p_passenger: outsider, p_provider: 'fake', p_now: NOW.toISOString(), p_hold_minutes: 15,
      p_items: [{ instance_id: inst, pickup_position: 0, dropoff_position: 2, segment_m: 10000, seat_price_kobo: 100000, booking_fee_kobo: 10000 }],
    });
    expect(error?.message).toBe('NOT_AVAILABLE');
  });

  it('charges a member no booking fee: quote, hold and payment all equal the seat', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const staff = await makeUser();
    await join(acme, driver);
    await join(acme, staff);
    const inst = await firstInstance(await post(driver, 'group'));
    const quoted = await quoteBooking({ db, now: () => NOW }, staff, request(inst));
    if (!quoted.ok) throw new Error(quoted.message);
    expect(quoted.quote.lines[0].bookingFeeKobo).toBe(0);
    expect(quoted.quote.totalKobo).toBe(quoted.quote.lines[0].seatPriceKobo);
    const r = await startBooking({ db, payments, now: () => NOW }, staff, { ...request(inst), expectedTotalKobo: quoted.quote.totalKobo });
    expect(r.ok).toBe(true);
    const { data: b } = await db.from('bookings').select('booking_fee_kobo, seat_price_kobo, payment_id').eq('trip_instance_id', inst).eq('passenger_id', staff).single();
    expect(b!.booking_fee_kobo).toBe(0);
    const { data: pay } = await db.from('payments').select('amount_kobo').eq('id', b!.payment_id).single();
    expect(pay!.amount_kobo).toBe(b!.seat_price_kobo);
  });

  it('still charges the public fee to a non-member booking a both trip', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const outsider = await makeUser();
    await join(acme, driver);
    const inst = await firstInstance(await post(driver, 'both'));
    const quoted = await quoteBooking({ db, now: () => NOW }, outsider, request(inst));
    if (!quoted.ok) throw new Error(quoted.message);
    expect(quoted.quote.lines[0].bookingFeeKobo).toBe(10000);
  });

  it('hides group trips from a removed member but keeps their confirmed booking', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const staff = await makeUser();
    await join(acme, driver);
    await join(acme, staff);
    const trip = await post(driver, 'group');
    const inst = await firstInstance(trip);
    const quoted = await quoteBooking({ db, now: () => NOW }, staff, request(inst));
    if (!quoted.ok) throw new Error(quoted.message);
    const started = await startBooking({ db, payments, now: () => NOW }, staff, { ...request(inst), expectedTotalKobo: quoted.quote.totalKobo });
    if (!started.ok) throw new Error(started.message);
    const { data: pay } = await db.from('payments').select('amount_kobo').eq('reference', started.reference).single();
    await db.rpc('confirm_payment', { p_reference: started.reference, p_paid_amount_kobo: pay!.amount_kobo, p_now: NOW.toISOString() }).throwOnError();

    await db.from('company_members').update({ status: 'removed', removed_at: NOW.toISOString() }).eq('user_id', staff).throwOnError();
    expect((await find(staff)).map((r) => r.tripId)).not.toContain(trip);
    const mine = await listMyBookings(db, staff, ['confirmed']);
    expect(mine).toHaveLength(1);
  });

  it('stops the company side when the driver leaves: group trip gone, both trip public with the public fee', async () => {
    const acme = await makeCompany();
    const driver = await makeUser({ driver: true });
    const staff = await makeUser();
    await join(acme, driver);
    await join(acme, staff);
    const groupTrip = await post(driver, 'group');
    const bothTrip = await post(driver, 'both');
    const groupInst = await firstInstance(groupTrip);
    expect((await find(staff)).map((r) => r.tripId)).toEqual(expect.arrayContaining([groupTrip, bothTrip]));

    await db.from('company_members').update({ status: 'removed', removed_at: NOW.toISOString() }).eq('user_id', driver).throwOnError();

    const after = await find(staff);
    expect(after.map((r) => r.tripId)).not.toContain(groupTrip);
    const both = after.find((r) => r.tripId === bothTrip)!;
    expect(both.companyName).toBeNull();
    expect(both.bookingFeeKobo).toBe(10000);
    expect(await getInstanceDetail({ db, now: () => NOW }, staff, groupInst, 0, 2)).toBeNull();
    const { error } = await db.rpc('create_booking_hold', {
      p_reference: `ss_${randomInt(1e9)}`, p_passenger: staff, p_provider: 'fake', p_now: NOW.toISOString(), p_hold_minutes: 15,
      p_items: [{ instance_id: groupInst, pickup_position: 0, dropoff_position: 2, segment_m: 10000, seat_price_kobo: 100000, booking_fee_kobo: 10000 }],
    });
    expect(error?.message).toBe('NOT_AVAILABLE');
    const q2 = await quoteBooking({ db, now: () => NOW }, staff, request(await firstInstance(bothTrip)));
    if (!q2.ok) throw new Error(q2.message);
    expect(q2.quote.lines[0].bookingFeeKobo).toBe(10000);
  });
});
