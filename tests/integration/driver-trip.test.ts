import { randomInt, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip } from '@/features/trips/post-trip';
import { getDriverTripDetail } from '@/features/trips/queries';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const NOW = new Date('2026-12-02T09:00:00Z');
const HOUR = 3_600_000;

async function makeUser(first: string, last: string, driver = false): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db.from('profiles').update({
    first_name: first, last_name: last, date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id);
  if (e) throw e;
  if (driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `T${randomInt(100000, 999999)}XY`, make: 'Honda', model: 'Civic', seats: 5,
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

async function addBooking(instanceId: string, passenger: string, status: 'confirmed' | 'pending_payment' | 'expired', holdExpiresAt: Date) {
  const { data: pay, error } = await db.from('payments').insert({
    reference: randomUUID(), passenger_id: passenger, amount_kobo: 10000, provider: 'fake',
  }).select('id').single();
  if (error) throw error;
  const { error: e2 } = await db.from('bookings').insert({
    payment_id: pay.id, trip_instance_id: instanceId, passenger_id: passenger, pickup_position: 0, dropoff_position: 2,
    segment_m: 1000, seat_price_kobo: 5000, booking_fee_kobo: 10000, status, hold_expires_at: holdExpiresAt.toISOString(),
  });
  if (e2) throw e2;
}

afterEach(async () => {
  for (const id of created.splice(0)) {
    await db.from('driver_applications').delete().eq('user_id', id);
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) throw new Error(`cleanup failed for ${id}: ${error.message}`);
  }
});

describe('getDriverTripDetail', () => {
  it('is private to the driver and counts confirmed vs held seats', async () => {
    const driver = await makeUser('Bisi', 'Lawal', true);
    const other = await makeUser('Ola', 'Eze', true);
    const [ada, tim, old] = [await makeUser('Ada', 'Okafor'), await makeUser('Tim', 'Bello'), await makeUser('Old', 'Hold')];
    const r = await postTrip({ db, maps: new FakeMapsProvider(), now: () => NOW }, driver, {
      kind: 'one_off', oneOffDate: '2026-12-03', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
      seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: false, hasAc: false, quietRide: false,
    });
    if (!r.ok) throw new Error(r.message);
    const { data: inst } = await db.from('trip_instances').select('id').eq('trip_id', r.tripId);
    const instanceId = inst![0].id;
    await addBooking(instanceId, ada, 'confirmed', new Date(NOW.getTime() + HOUR));
    await addBooking(instanceId, tim, 'pending_payment', new Date(NOW.getTime() + HOUR));
    await addBooking(instanceId, old, 'pending_payment', new Date(NOW.getTime() - HOUR)); // lapsed hold

    expect(await getDriverTripDetail(db, other, r.tripId, NOW)).toBeNull();
    expect(await getDriverTripDetail(db, driver, 'not-a-uuid', NOW)).toBeNull();

    const detail = await getDriverTripDetail(db, driver, r.tripId, NOW);
    expect(detail?.instances).toHaveLength(1);
    const i = detail!.instances[0];
    expect(i.seatsOffered).toBe(3);
    expect(i.booked).toBe(1);
    expect(i.held).toBe(1);
    expect(i.passengers.map((p) => p.name)).toEqual(['Ada O.']);
    expect(i.passengers[0]).toMatchObject({ pickupName: 'Gbagada Phase 2', dropoffName: 'Marina (CMS)', conversationId: null });
  });
});
