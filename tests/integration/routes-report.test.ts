import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { buildRoutesReport, parseFilters } from '@/features/metrics/routes-report';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const maps = new FakeMapsProvider();
const NOW = new Date('2031-03-09T09:00:00Z');
const users: string[] = [];

async function makeUser(driver: boolean): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id).throwOnError();
  if (driver) {
    await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `R${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
    }).throwOnError();
  }
  return data.user.id;
}

// A far-off window where no seed or other test has data; only the rows this test inserts are removed.
const eventIds: number[] = [];

afterAll(async () => {
  if (eventIds.length) await db.from('search_events').delete().in('id', eventIds);
  for (const u of users) await deleteUserAndData(db, u, new FakeNotifier(db)).catch(() => {});
});

describe('buildRoutesReport', () => {
  it('combines trip supply with searches on the same route', async () => {
    const driver = await makeUser(true);
    const passengers = [await makeUser(false), await makeUser(false)];
    const t = await postTrip({ db, maps, now: () => NOW }, driver, {
      kind: 'one_off', oneOffDate: '2031-03-10', placeIds: ['gbagada-2', 'marina'], departureTime: '07:30',
      seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: false, hasAc: true, quietRide: false, visibility: 'public',
    });
    if (!t.ok) throw new Error(t.message);
    const { data: inst } = await db.from('trip_instances').select('id').eq('trip_id', t.tripId).single();
    const req = { instanceId: inst!.id, pickupPosition: 0, dropoffPosition: 1, period: 'day' as const };
    for (const passenger of passengers) {
      const q = await quoteBooking({ db, now: () => NOW }, passenger, req);
      if (!q.ok) throw new Error(q.message);
      const r = await startBooking({ db, payments: new FakePaymentProvider(db), now: () => NOW }, passenger, { ...req, expectedTotalKobo: q.quote.totalKobo });
      if (!r.ok) throw new Error(r.message);
      await db.from('fake_payment_charges').insert({ reference: r.reference, status: 'success', amount_kobo: q.quote.totalKobo }).throwOnError();
      await confirmPayment({ db, payments: new FakePaymentProvider(db), now: () => NOW }, r.reference);
    }

    const { data: inserted } = await db.from('search_events').insert([
      { searched_at: NOW.toISOString(), from_area: 'Gbagada', to_area: 'Marina', wanted_hour: 8, outcome: 'none', company_only: false },
      { searched_at: NOW.toISOString(), from_area: 'Gbagada', to_area: 'Marina', wanted_hour: 8, outcome: 'found', company_only: false },
    ]).select('id').throwOnError();
    eventIds.push(...inserted!.map((e) => e.id));

    const f = parseFilters({}, new Date('2031-03-11T09:00:00Z'));
    const rows = await buildRoutesReport(db, { ...f, from: new Date('2031-03-08T00:00:00Z'), to: new Date('2031-03-12T00:00:00Z') });
    const row = rows.find((x) => x.route === 'Gbagada → Marina');
    expect(row).toMatchObject({ trips: 1, seatsOffered: 3, seatsBooked: 2, fullPct: 67, searches: 2, noCar: 1 });
  });
});
