import { confirmPayment } from '@/features/booking/confirm-payment';
import { listPendingRefunds } from '@/features/booking/my-bookings';
import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking, type BookingPeriod } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';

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
async function book(p: string, instanceId: string, period: BookingPeriod = 'day', now = NOW, pickupPosition = 0) {
  const r = await quoteBooking({ db, now: () => now }, p, req(instanceId, period, pickupPosition));
  if (!r.ok) return r;
  return startBooking(depsAt(now), p, { ...req(instanceId, period, pickupPosition), expectedTotalKobo: r.quote.totalKobo });
}
const one = { ...oneOff, seatsOffered: 1 };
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
afterEach(async () => {
  for (const id of created.splice(0)) {
    await db.from('driver_applications').delete().eq('user_id', id);
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) throw new Error(`cleanup failed for ${id}: ${error.message}`);
  }
});

describe('listPendingRefunds', () => {
  it('lists refund_due bookings with route and amount', async () => {
    const { inst } = await setup(one);
    const a = await makeUser();
    const b = await makeUser();
    const refA = await holdRef(a, inst.id);
    await holdRef(b, inst.id, new Date(NOW.getTime() + 16 * MIN));
    await charge(refA, 'success');
    await confirmAt(refA, new Date(NOW.getTime() + 17 * MIN));
    const r = await listPendingRefunds(db, a);
    expect(r.payments).toEqual([]);
    expect(r.bookings).toHaveLength(1);
    expect(r.bookings[0]).toMatchObject({ pickupName: expect.any(String), dropoffName: expect.any(String) });
    const pay = await payment(refA);
    expect(r.bookings[0].priceKobo).toBe(Number(pay.amount_kobo));
    expect((await listPendingRefunds(db, b)).bookings).toEqual([]);
  });

  it('lists captured-but-unmatched payments with the ledger amount', async () => {
    const { inst } = await setup();
    const p = await makeUser();
    const ref = await holdRef(p, inst.id);
    await charge(ref, 'success', 100);
    await confirmAt(ref, NOW);
    const r = await listPendingRefunds(db, p);
    expect(r.bookings).toEqual([]);
    expect(r.payments).toHaveLength(1);
    expect(r.payments[0].amountKobo).toBe(100);
    const other = await makeUser();
    expect(await listPendingRefunds(db, other)).toEqual({ bookings: [], payments: [] });
  });
});

