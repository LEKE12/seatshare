import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import {
  buildRidesExport, companyMonthSummary, openInvoicesDueKobo, csvText, listCompanyRides, ridesCsv, subsidyUsageByStaff, type CompanyRide,
} from '@/features/companies/reports';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

let signedIn: string | null = null;
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) } }),
}));

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const maps = new FakeMapsProvider();
const NOW = new Date('2026-11-10T09:00:00Z');
const MIN = 60_000;
const users: string[] = [];
const companies: string[] = [];

async function makeUser(first: string, opts: { driver?: boolean; admin?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  await db.from('profiles').update({
    first_name: first, last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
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

const trip = (date: string, visibility: 'group' | 'public', departureTime = '06:45'): NewTripInput => ({
  kind: 'one_off', oneOffDate: date, placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime,
  seatsOffered: 3, ratePerKmKobo: 4000, womenOnly: false, noSmoking: false, hasAc: true, quietRide: false, visibility,
});

let company: string;
let driver: string;
let ada: string;
let bola: string;
let outsider: string;
let planner: string;
let inst: Record<string, string>;
const bookings: Record<string, string> = {};

async function postAndGet(date: string, visibility: 'group' | 'public', time?: string): Promise<string> {
  const t = await postTrip({ db, maps, now: () => NOW }, driver, trip(date, visibility, time));
  if (!t.ok) throw new Error(t.message);
  const { data } = await db.from('trip_instances').select('id').eq('trip_id', t.tripId).single();
  return data!.id;
}
async function book(user: string, instanceId: string): Promise<string> {
  const req = { instanceId, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const };
  const q = await quoteBooking({ db, now: () => NOW }, user, req);
  if (!q.ok) throw new Error(q.message);
  const r = await startBooking({ db, payments: new FakePaymentProvider(db), now: () => NOW }, user, { ...req, expectedTotalKobo: q.quote.totalKobo });
  if (!r.ok) throw new Error(r.message);
  await db.from('fake_payment_charges').insert({ reference: r.reference, status: 'success', amount_kobo: q.quote.totalKobo }).throwOnError();
  await confirmPayment({ db, payments: new FakePaymentProvider(db), now: () => NOW }, r.reference);
  const { data } = await db.from('bookings').select('id').eq('trip_instance_id', instanceId).eq('passenger_id', user).single();
  return data!.id;
}

beforeAll(async () => {
  const { data: c } = await db.from('companies').insert({ name: 'Acme Ltd', billing_mode: 'invoice', monthly_fee_kobo: 0 }).select('id').single().throwOnError();
  company = c!.id;
  companies.push(company);
  await db.from('company_subsidy_rules').insert({ company_id: company, kind: 'fixed', amount_kobo: 30000, monthly_cap_kobo: 100000 }).throwOnError();
  driver = await makeUser('Dayo', { driver: true });
  ada = await makeUser('Ada');
  bola = await makeUser('Bola');
  outsider = await makeUser('Chidi');
  planner = await makeUser('Pat');
  for (const [u, role] of [[driver, 'staff'], [ada, 'staff'], [bola, 'staff'], [planner, 'admin']] as const) {
    await db.from('company_members').insert({ company_id: company, user_id: u, role, joined_via: 'admin' }).throwOnError();
  }
  inst = {
    a: await postAndGet('2026-11-20', 'group'),
    b: await postAndGet('2026-11-25', 'group'),
    pub: await postAndGet('2026-11-22', 'public'),
    dec: await postAndGet('2026-12-01', 'group', '00:30'), // 2026-11-30T23:30Z: December in Lagos
  };
  bookings.adaA = await book(ada, inst.a);
  bookings.adaB = await book(ada, inst.b);
  bookings.bolaA = await book(bola, inst.a);
  bookings.adaPublic = await book(ada, inst.pub);
  bookings.bolaDec = await book(bola, inst.dec);
});

afterAll(async () => {
  for (const id of companies) await db.from('company_members').delete().eq('company_id', id);
  for (const id of users.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
  for (const id of companies.splice(0)) {
    await db.from('company_subsidy_rules').delete().eq('company_id', id);
    await db.from('companies').delete().eq('id', id);
  }
});

describe('company reports', () => {
  it('lists the month\'s company rides newest first, leaving out public trips and other months', async () => {
    const rows = await listCompanyRides(db, company, '2026-11', NOW);
    expect(rows).toHaveLength(3);
    expect(rows[0].bookingId).toBe(bookings.adaB);
    const times = rows.map((r) => r.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(rows.map((r) => r.bookingId)).not.toContain(bookings.adaPublic);
    expect(rows.map((r) => r.bookingId)).not.toContain(bookings.bolaDec);
    expect(rows[0]).toMatchObject({ staffName: 'Ada Obi', seatKobo: 65000, subsidyKobo: 30000, staffPaidKobo: 35000, status: 'confirmed' });
    expect(rows[0].route).toContain('→');
    const dec = await listCompanyRides(db, company, '2026-12', NOW);
    expect(dec.map((r) => r.bookingId)).toEqual([bookings.bolaDec]);
  });

  it('sums the subsidy per person with the monthly cap, and the home summary agrees', async () => {
    const usage = await subsidyUsageByStaff(db, company, '2026-11', NOW);
    expect(usage.find((u) => u.staffName === 'Ada Obi')).toEqual({ staffName: 'Ada Obi', rides: 2, subsidyKobo: 60000, capKobo: 100000 });
    expect(usage.find((u) => u.staffName === 'Bola Obi')).toEqual({ staffName: 'Bola Obi', rides: 1, subsidyKobo: 30000, capKobo: 100000 });
    expect(usage.find((u) => u.staffName === 'Chidi Obi')).toBeUndefined();
    expect(await companyMonthSummary(db, company, '2026-11', NOW)).toEqual({ rides: 3, subsidyKobo: 90000 });
  });

  it('charges what the ledger holds once released, and nothing after a dispute refund', async () => {
    // Trip a ended and released: the company is charged its share from company_receivable.
    const dep = new Date((await db.from('trip_instances').select('departure_at').eq('id', inst.a).single()).data!.departure_at);
    const ended = new Date(dep.getTime() + 40 * MIN);
    await db.from('trip_instances').update({ status: 'completed', ended_at: ended.toISOString() }).eq('id', inst.a).throwOnError();
    await db.from('bookings').update({ status: 'completed' }).in('id', [bookings.adaA, bookings.bolaA]).throwOnError();
    const at = new Date(ended.getTime() + 121 * MIN).toISOString();
    for (const id of [bookings.adaA, bookings.bolaA]) {
      const { error } = await db.rpc('release_booking', { p_booking: id, p_now: at });
      if (error) throw error;
    }
    const ride = async (id: string) => (await listCompanyRides(db, company, '2026-11', NOW)).find((r) => r.bookingId === id)!;
    expect((await ride(bookings.adaA)).subsidyKobo).toBe(30000);
    // A dispute refund of the seat gives the company its share back.
    const admin = await makeUser('Root', { admin: true });
    await db.from('bookings').update({ disputed_at: at }).eq('id', bookings.bolaA).throwOnError();
    const { error } = await db.rpc('resolve_dispute', { p_booking: bookings.bolaA, p_admin: admin, p_outcome: 'refund_seat', p_now: at });
    if (error) throw error;
    const refunded = await ride(bookings.bolaA);
    expect(refunded.subsidyKobo).toBe(0);
    expect(refunded.staffPaidKobo).toBe(35000 - 35000);
    expect(await companyMonthSummary(db, company, '2026-11', NOW)).toEqual({ rides: 3, subsidyKobo: 60000 });
  });
});

describe('open invoices due', () => {
  it('sums every open invoice, not just the latest 24', async () => {
    const co = (await db.from('companies').insert({ name: 'Many Invoices', billing_mode: 'invoice', monthly_fee_kobo: 0 }).select('id').single().throwOnError()).data!.id;
    companies.push(co);
    const rows = Array.from({ length: 30 }, (_, i) => {
      const m = i % 12 + 1;
      const month = `${2020 + Math.floor(i / 12)}-${String(m).padStart(2, '0')}`;
      return {
        company_id: co, month, fee_kobo: 100, subsidy_kobo: 0, total_kobo: 100, amount_due_kobo: 100,
        status: i === 0 ? 'paid' : 'open', issued_at: NOW.toISOString(), due_at: NOW.toISOString(),
      };
    });
    await db.from('company_invoices').insert(rows).throwOnError();
    expect(await openInvoicesDueKobo(db, co)).toBe(29 * 100);
    expect(await openInvoicesDueKobo(db, company)).toBe(0);
    await db.from('company_invoices').delete().eq('company_id', co);
  });
});

describe('ridesCsv', () => {
  const row = (over: Partial<CompanyRide>): CompanyRide => ({
    bookingId: 'b', staffName: 'Ada Obi', date: new Date('2026-11-20T05:45:00Z'), route: 'Gbagada → Marina',
    seatKobo: 65000, subsidyKobo: 30000, staffPaidKobo: 35000, status: 'completed', ...over,
  });

  it('has the exact header and naira amounts with 2 decimals', () => {
    const [header, line] = ridesCsv([row({})]).split('\r\n');
    expect(header).toBe('date,staff,route,status,seat_naira,company_paid_naira,staff_paid_naira');
    expect(line).toBe('2026-11-20,Ada Obi,Gbagada → Marina,completed,650.00,300.00,350.00');
    expect(ridesCsv([row({ seatKobo: 5, subsidyKobo: 0, staffPaidKobo: 1234567 })])).toContain(',0.05,0.00,12345.67');
  });

  it('prefixes cells starting with = + - @ and quotes commas, quotes and newlines', () => {
    for (const c of ['=SUM(A1)', '+1', '-1', '@cmd']) expect(csvText(c)).toBe(`'${c}`);
    expect(csvText('Obi, Ada')).toBe('"Obi, Ada"');
    expect(csvText('say "hi"')).toBe('"say ""hi"""');
    expect(csvText('a\nb')).toBe('"a\nb"');
    expect(csvText('=A,B')).toBe(`"'=A,B"`);
    expect(ridesCsv([row({ staffName: '=HYPERLINK("x")' })])).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('export route', () => {
  const call = async (user: string | null, month = '2026-11') => {
    signedIn = user;
    const { GET } = await import('@/app/company/export/route');
    return GET(new Request(`http://localhost/company/export?month=${month}`));
  };

  it('refuses non-admins, staff and signed-out visitors with 403', async () => {
    for (const u of [outsider, ada, null]) expect((await call(u)).status).toBe(403);
    expect((await buildRidesExport(db, ada, '2026-11', NOW)).ok).toBe(false);
  });

  it('refuses a company admin whose account is paused or removed, or not verified', async () => {
    for (const patch of [{ status: 'paused' as const }, { status: 'removed' as const }, { status: 'active' as const, verification_status: 'unverified' as const }]) {
      await db.from('profiles').update(patch).eq('id', planner).throwOnError();
      expect((await call(planner)).status).toBe(403);
      expect((await buildRidesExport(db, planner, '2026-11', NOW)).ok).toBe(false);
    }
    await db.from('profiles').update({ status: 'active', verification_status: 'verified' }).eq('id', planner).throwOnError();
    expect((await call(planner)).status).toBe(200);
  });

  it('gives a company admin the CSV as an attachment named for the company and month', async () => {
    const res = await call(planner);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="seatshare-acme-ltd-2026-11.csv"');
    const body = await res.text();
    expect(body.split('\r\n')[0]).toBe('date,staff,route,status,seat_naira,company_paid_naira,staff_paid_naira');
    expect((await call(planner, 'nope')).status).toBe(400);
  });
});
