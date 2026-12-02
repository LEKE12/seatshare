import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { listMyBookings } from '@/features/booking/my-bookings';
import { searchTrips } from '@/features/search/search';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const maps = new FakeMapsProvider();
const NOW = new Date('2026-12-02T09:00:00Z');
const payments = new FakePaymentProvider(db);
const phones: string[] = [];

async function makeUser(opts: { driver?: boolean } = {}): Promise<{ id: string; phone: string }> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  phones.push(phone);
  await db.from('profiles').update({
    first_name: 'Tunde', last_name: 'Bakare', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id).throwOnError();
  if (opts.driver) {
    await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `T${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
      licence_number: 'LIC123', bank_code: '058', bank_account_number: '0123456789', bank_account_name: 'Tunde Bakare',
    }).throwOnError();
  }
  return { id: data.user.id, phone };
}

const oneOff: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: true, hasAc: true, quietRide: false,
};

async function paidBooking() {
  const driver = await makeUser({ driver: true });
  const passenger = await makeUser();
  const r = await postTrip({ db, maps, now: () => NOW }, driver.id, oneOff);
  if (!r.ok) throw new Error(r.message);
  const { data: insts } = await db.from('trip_instances').select('id').eq('trip_id', r.tripId);
  const instanceId = insts![0].id;
  const req = { instanceId, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const };
  const q = await quoteBooking({ db, now: () => NOW }, passenger.id, req);
  if (!q.ok) throw new Error(q.message);
  const s = await startBooking({ db, payments, now: () => NOW }, passenger.id, { ...req, expectedTotalKobo: q.quote.totalKobo });
  if (!s.ok) throw new Error(s.message);
  const reference = (s as { reference: string }).reference;
  await db.from('fake_payment_charges').insert({ reference, status: 'success', amount_kobo: q.quote.totalKobo }).throwOnError();
  await confirmPayment({ db, payments, now: () => new Date(NOW.getTime() + 60_000) }, reference);
  return { driver, passenger, tripId: r.tripId, instanceId, reference };
}

afterEach(async () => {
  for (const id of created.splice(0)) {
    if ((await db.auth.admin.getUserById(id)).data.user?.banned_until) continue; // already anonymised by the test
    if ((await db.from('profiles').select('id').eq('id', id)).data?.length) await deleteUserAndData(db, id, new FakeNotifier(db), () => NOW);
  }
});

describe('money protection', () => {
  it('anonymises a passenger with a paid booking, keeps money rows, frees the phone', async () => {
    const { passenger, reference } = await paidBooking();
    const { data: pay } = await db.from('payments').select('id').eq('reference', reference).single();
    const res = await deleteUserAndData(db, passenger.id, new FakeNotifier(db), () => NOW);
    expect(res.mode).toBe('anonymised');
    expect((await db.from('payments').select('id').eq('passenger_id', passenger.id)).data).toHaveLength(1);
    expect((await db.from('bookings').select('id').eq('passenger_id', passenger.id)).data).toHaveLength(1);
    const { data: rows } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('payment_id', pay!.id);
    expect(rows!.length).toBeGreaterThan(0);
    const sum = (k: 'debit_kobo' | 'credit_kobo') => rows!.reduce((a, r) => a + Number(r[k]), 0);
    expect(sum('debit_kobo')).toBe(sum('credit_kobo'));
    const { data: p } = await db.from('profiles').select('first_name, last_name, status, nin_hash, photo_path').eq('id', passenger.id).single();
    expect(p).toMatchObject({ first_name: 'Removed', last_name: 'User', status: 'removed', nin_hash: null, photo_path: null });
    // the phone can be registered again by a new account with a fresh profile
    const again = await db.auth.admin.createUser({ phone: passenger.phone, phone_confirm: true });
    expect(again.error).toBeNull();
    created.push(again.data.user!.id);
    expect(again.data.user!.id).not.toBe(passenger.id);
    const { data: np } = await db.from('profiles').select('status, phone').eq('id', again.data.user!.id).single();
    expect(np).toEqual({ status: 'active', phone: `+${passenger.phone}` });
  });

  it('anonymises a driver with a booked trip: trip stopped, not searchable', async () => {
    const { driver, passenger, tripId } = await paidBooking();
    await db.from('profiles').update({ is_admin: true }).eq('id', driver.id).throwOnError();
    const { data: app0 } = await db.from('driver_applications').select('id').eq('user_id', driver.id).single();
    await db.from('driver_documents').insert({ application_id: app0!.id, kind: 'vehicle_front', storage_path: `${driver.id}/x.jpg` }).throwOnError();
    const res = await deleteUserAndData(db, driver.id, new FakeNotifier(db), () => NOW);
    expect(res.mode).toBe('anonymised');
    const { data: prof } = await db.from('profiles').select('is_admin, status').eq('id', driver.id).single();
    expect(prof).toEqual({ is_admin: false, status: 'removed' });
    const { data: app } = await db.from('driver_applications')
      .select('plate, licence_number, make, model, colour, bank_code, bank_account_number, bank_account_name').eq('user_id', driver.id).single();
    expect(app).toEqual({
      plate: `REMOVED-${driver.id.slice(0, 8)}`, licence_number: null, make: 'Toyota', model: 'Corolla', colour: 'silver',
      bank_code: '058', bank_account_number: '0123456789', bank_account_name: 'Tunde Bakare',
    });
    expect((await db.from('driver_documents').select('id').eq('application_id', app0!.id)).data).toHaveLength(0);
    // The driver's future departures are cancelled with a full refund (Phase 3 task 3), but past bookings keep the car.
    expect(await listMyBookings(db, passenger.id, ['confirmed'])).toHaveLength(0);
    const mine = await listMyBookings(db, passenger.id, ['cancelled_by_driver']);
    expect(mine).toHaveLength(1);
    expect(mine[0].car).toBe('silver Toyota Corolla');
    const { data: t } = await db.from('trips').select('status').eq('id', tripId).single();
    expect(t!.status).toBe('stopped');
    const found = await searchTrips({ db, maps, now: () => NOW }, null, { fromPlaceId: 'gbagada-2', toPlaceId: 'marina', date: '2026-12-03' });
    expect(found.ok && found.results.filter((r) => JSON.stringify(r).includes(tripId))).toEqual([]);
  });

  it('stop_user_trips cancels future instances without live bookings and returns the count', async () => {
    const driver = await makeUser({ driver: true });
    const r = await postTrip({ db, maps, now: () => NOW }, driver.id, oneOff);
    if (!r.ok) throw new Error(r.message);
    const { data: n, error } = await db.rpc('stop_user_trips', { p_user: driver.id, p_now: NOW.toISOString() });
    expect(error).toBeNull();
    expect(n).toBe(1);
    const { data: insts } = await db.from('trip_instances').select('status').eq('trip_id', r.tripId);
    expect(insts!.map((i) => i.status)).toEqual(['cancelled']);
  });

  it('deletes a user with no money rows outright', async () => {
    const u = await makeUser();
    const res = await deleteUserAndData(db, u.id, new FakeNotifier(db), () => NOW);
    expect(res.mode).toBe('deleted');
    expect((await db.from('profiles').select('id').eq('id', u.id)).data).toHaveLength(0);
  });
});
