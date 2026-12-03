/**
 * Demo data for trying the app locally: ready accounts and a few Lagos trips.
 * Run on a fresh local database:  pnpm db:reset && pnpm demo:seed
 * Refuses to run against anything but a local Supabase.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { FakeMapsProvider } from '../src/features/maps/fake-provider';
import { getPricingSettings } from '../src/features/pricing/settings';
import { postTrip, type NewTripInput } from '../src/features/trips/post-trip';

function loadEnvLocal(): void {
  if (!existsSync('.env.local')) return;
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

type Person = { phone: string; first: string; last: string; gender: 'female' | 'male'; driver?: Car & Bank; admin?: boolean };
type Car = { plate: string; make: string; model: string; colour: string; seats: number };
type Bank = { bank_code: string; bank_account_number: string; bank_account_name: string };

const PEOPLE: Person[] = [
  {
    phone: '2348000000001', first: 'Bisi', last: 'Lawal', gender: 'female',
    driver: { plate: 'LND123AB', make: 'Toyota', model: 'Corolla', colour: 'Silver', seats: 4,
      bank_code: '058', bank_account_number: '0123456789', bank_account_name: 'BISI LAWAL' },
  },
  {
    phone: '2348000000002', first: 'Chidi', last: 'Eze', gender: 'male',
    driver: { plate: 'KJA456CD', make: 'Honda', model: 'Accord', colour: 'Black', seats: 4,
      bank_code: '044', bank_account_number: '0987654321', bank_account_name: 'CHIDI EZE' },
  },
  { phone: '2348000000003', first: 'Ada', last: 'Okafor', gender: 'female' },
  { phone: '2348000000004', first: 'Tola', last: 'Admin', gender: 'female', admin: true },
];

/** Lagos (UTC+1, no DST) date and HH:MM of an instant. */
function lagosParts(d: Date): { date: string; time: string } {
  const iso = new Date(d.getTime() + 3_600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

async function createPerson(db: SupabaseClient, p: Person): Promise<string> {
  const { data, error } = await db.auth.admin.createUser({ phone: p.phone, phone_confirm: true });
  if (error || !data.user) {
    throw new Error(
      `Could not create ${p.first} (${p.phone}): ${error?.message ?? 'no user'}. ` +
        'The demo needs a fresh database: run "pnpm db:reset" first, then "pnpm demo:seed".',
    );
  }
  const id = data.user.id;
  const { error: e1 } = await db.from('profiles').update({
    first_name: p.first, last_name: p.last, date_of_birth: '1992-04-01', gender: p.gender,
    verification_status: 'verified', status: 'active', is_admin: p.admin === true,
  }).eq('id', id);
  if (e1) throw new Error(`Profile for ${p.first}: ${e1.message}`);
  if (p.driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: id, status: 'approved', ...p.driver, bank_verified_at: new Date().toISOString(),
    });
    if (e2) throw new Error(`Driver application for ${p.first}: ${e2.message}`);
  }
  return id;
}

async function main(): Promise<void> {
  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Run "pnpm db:env" first: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing.');
  if (!LOCAL_HOSTS.includes(new URL(url).hostname)) throw new Error(`demo:seed only runs against a local Supabase, not ${url}`);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const ids: Record<string, string> = {};
  for (const p of PEOPLE) ids[p.first] = await createPerson(db, p);

  await db.from('emergency_contacts').insert({ user_id: ids.Ada, name: 'Mum', phone: '+2348031234567' });

  // Acme Ltd: prepaid, 50% subsidy, Chidi is the company admin and Ada is staff (joined with the invite code).
  const nowIso = new Date().toISOString();
  const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
    if (r.error) throw new Error(`${what}: ${r.error.message}`);
    return r.data;
  };
  const company = must(await db.rpc('admin_create_company', {
    p_admin: ids.Tola, p_name: 'Acme Ltd', p_domains: ['acme.ng'], p_billing_mode: 'prepaid', p_fee: 5_000_000, p_now: nowIso,
  }), 'Create Acme Ltd') as string;
  must(await db.rpc('admin_set_subsidy_rule', {
    p_admin: ids.Tola, p_company: company, p_now: nowIso,
    p_rule: { kind: 'percent', percent: 50, amount_kobo: null, monthly_cap_kobo: null, allowed_days: null, allowed_place_ids: null },
  }), 'Acme subsidy rule');
  must(await db.rpc('admin_set_company_admin', { p_admin: ids.Tola, p_company: company, p_user: ids.Chidi, p_now: nowIso }), 'Acme admin');
  const { data: acme } = await db.from('companies').select('invite_code').eq('id', company).single();
  must(await db.rpc('join_with_code', { p_user: ids.Ada, p_code: acme!.invite_code, p_now: nowIso }), 'Ada joins Acme');
  // These read the validated app env at import time, so load them only after .env.local is in place.
  const { FakePaymentProvider } = await import('../src/features/booking/payments/fake-provider');
  const { confirmPayment } = await import('../src/features/booking/confirm-payment');
  const { startTopUp } = await import('../src/features/companies/billing');
  const payments = new FakePaymentProvider(db);
  const top = await startTopUp({ db, payments }, ids.Chidi, 10_000_000);
  if (!top.ok) throw new Error(`Acme top-up: ${top.message}`);
  const reference = top.checkoutUrl.split('/dev/pay/')[1];
  must(await db.from('fake_payment_charges').insert({ reference, status: 'success', amount_kobo: 10_000_000 }), 'Acme charge');
  await confirmPayment({ db, payments }, reference);

  const pricing = await getPricingSettings(db);
  const rate = pricing.ratePerKmKobo;
  const deps = { db, maps: new FakeMapsProvider() };
  const now = new Date();
  const today = lagosParts(now).date;
  const soon = lagosParts(new Date(now.getTime() + 20 * 60_000));
  const tomorrow = lagosParts(new Date(now.getTime() + 24 * 3_600_000)).date;
  const base = { womenOnly: false, noSmoking: true, hasAc: true, quietRide: false, ratePerKmKobo: rate };

  const trips: Array<[string, string, NewTripInput]> = [
    ['Bisi', 'leaves in about 20 minutes (try trip day with this one)', {
      ...base, kind: 'one_off', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: soon.time, oneOffDate: soon.date,
      seatsOffered: 3, bookingMode: 'instant',
    }],
    ['Bisi', 'weekdays 06:45, Ikeja to Marina', {
      ...base, kind: 'repeating', placeIds: ['ikeja', 'maryland', 'yaba', 'obalende', 'marina'], departureTime: '06:45',
      daysOfWeek: [1, 2, 3, 4, 5], startDate: today, endDate: null, seatsOffered: 3, bookingMode: 'instant',
    }],
    ['Chidi', 'weekdays 07:15, Lekki to Victoria Island, driver approves each request', {
      ...base, kind: 'repeating', placeIds: ['lekki-1', 'ikoyi', 'vi'], departureTime: '07:15',
      daysOfWeek: [1, 2, 3, 4, 5], startDate: today, endDate: null, seatsOffered: 3, bookingMode: 'approve',
    }],
    ['Chidi', 'tomorrow 17:30, Marina to Festac', {
      ...base, kind: 'one_off', placeIds: ['marina', 'surulere', 'festac'], departureTime: '17:30', oneOffDate: tomorrow,
      seatsOffered: 3, bookingMode: 'instant',
    }],
  ];
  trips.push(['Chidi', 'tomorrow 08:00, Acme Ltd staff only (Lekki to Victoria Island)', {
    ...base, kind: 'one_off', placeIds: ['lekki-1', 'ikoyi', 'vi'], departureTime: '08:00', oneOffDate: tomorrow,
    seatsOffered: 3, bookingMode: 'instant', visibility: 'group',
  }]);
  for (const [driver, label, input] of trips) {
    const r = await postTrip(deps, ids[driver], input);
    if (!r.ok) throw new Error(`Trip "${label}" for ${driver}: ${r.message}`);
    console.log(`  trip: ${driver} — ${label}`);
  }

  console.log(`
Demo ready. Open http://localhost:3000/login and log in with code 123456:

  0800 000 0001  Bisi Lawal   driver (instant booking)
  0800 000 0002  Chidi Eze    driver (one trip needs his approval), Acme Ltd company admin (/company)
  0800 000 0003  Ada Okafor   passenger, Acme Ltd staff (has an emergency contact)
  0800 000 0004  Tola Admin   staff (admin pages, /admin/companies)
  0800 000 0005, 0800 000 0006  spare numbers: sign up as new users

Acme Ltd (prepaid, ₦100,000 balance, 50% subsidy): Ada sees Chidi's "Acme Ltd staff only" trip tomorrow 08:00.
Other people join Acme at /join with invite code ${acme!.invite_code}, or with a work email at acme.ng.

Use a normal window for one person and a private/incognito window for another.
Bisi's Gbagada → Marina trip leaves at ${soon.time} (Lagos time) — book it as Ada, then start it as Bisi.`);
}

main().catch((e: unknown) => {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
