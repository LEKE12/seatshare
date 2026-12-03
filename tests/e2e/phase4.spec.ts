import { execFileSync } from 'node:child_process';
import { test, expect, devices, type BrowserContext, type Page } from '@playwright/test';
import { deleteE2eUsers, localServiceClient } from './local-guard';
import { formatNaira } from '../../src/lib/money';

const DRIVER_PHONE = '+2348000000005';
const PASSENGER_PHONE = '+2348000000006';
const ADMIN_PHONE = '+2348000000004';

// Stop coordinates come from the fake maps provider (src/features/maps/places.ts).
const GBAGADA = { latitude: 6.556, longitude: 3.388 };
const MARINA = { latitude: 6.4517, longitude: 3.3896 };

/** A verified, active user; drivers also get an approved application with a verified bank account. */
async function seedUser(
  phone: string, first: string, last: string,
  opts: { driver?: boolean; admin?: boolean } = {},
) {
  const db = localServiceClient();
  const { data, error } = await db.auth.admin.createUser({ phone: phone.replace(/^\+/, ''), phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  const { error: e1 } = await db.from('profiles').update({
    first_name: first, last_name: last, date_of_birth: '1992-04-01', gender: 'female', verification_status: 'verified',
    status: 'active', is_admin: opts.admin === true,
  }).eq('id', data.user.id);
  if (e1) throw e1;
  if (opts.driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: 'E2E123XY', make: 'Honda', model: 'Civic', colour: 'Blue', seats: 4,
      bank_code: '058', bank_account_number: '0123456789', bank_account_name: 'BISI LAWAL', bank_verified_at: new Date().toISOString(),
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

async function login(page: Page, phone: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);
}

async function pickPlace(page: Page, label: string, query: string, name: string) {
  await page.getByLabel(label, { exact: true }).fill(query);
  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  await page.getByRole('button', { name }).click();
}

function localContext(browser: import('@playwright/test').Browser, geo: { latitude: number; longitude: number }) {
  return browser.newContext({ ...devices['Pixel 7'], geolocation: geo, permissions: ['geolocation'] });
}

/** Lagos (UTC+1, no DST) date and HH:MM of an instant. */
function lagosParts(d: Date): { date: string; time: string } {
  const iso = new Date(d.getTime() + 3_600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** Earlier runs leave their company behind (ledger rows keep it); take its domain and code out of play so this run's company is the one found. */
async function retireOldCompanies() {
  const { error } = await localServiceClient().from('companies')
    .update({ email_domains: [], invite_code_enabled: false }).eq('name', 'Acme Ltd');
  if (error) throw error;
}

test('company groups: set up, top up, join, group trip with subsidy, trip day, settlement and reports', async ({ browser }) => {
  test.setTimeout(480_000);
  await deleteE2eUsers();
  await retireOldCompanies();
  const db = localServiceClient();
  await seedUser(DRIVER_PHONE, 'Bisi', 'Lawal', { driver: true });
  const passengerId = await seedUser(PASSENGER_PHONE, 'Ada', 'Okafor');
  await seedUser(ADMIN_PHONE, 'Tola', 'Admin', { admin: true });

  const driverCtx = await localContext(browser, GBAGADA);
  const passengerCtx = await localContext(browser, GBAGADA);
  // See phase3.spec.ts: answer one-shot getCurrentPosition() calls with the watch's latest fix.
  await driverCtx.addInitScript(() => {
    const g = navigator.geolocation;
    const w = window as unknown as { __fix?: GeolocationPosition };
    const watch = g.watchPosition.bind(g);
    const once = g.getCurrentPosition.bind(g);
    g.watchPosition = (ok, fail, opts) => watch((p) => { w.__fix = p; ok(p); }, fail, opts);
    g.getCurrentPosition = (ok, fail, opts) => (w.__fix ? ok(w.__fix) : once(ok, fail, opts));
  });
  const adminCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const outCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const driver = await driverCtx.newPage();
  const passenger = await passengerCtx.newPage();
  const admin = await adminCtx.newPage();
  const out = await outCtx.newPage();
  const contexts: BrowserContext[] = [driverCtx, passengerCtx, adminCtx, outCtx];

  const { data: policy } = await db.from('policy_settings').select('payout_min_kobo').eq('id', 1).single();
  const originalPayoutMin = policy!.payout_min_kobo;
  try {
    // 1. The platform admin creates Acme Ltd, sets a 50% subsidy and makes the driver its company admin.
    await login(admin, '08000000004');
    await admin.goto('/admin/companies', { waitUntil: 'networkidle' });
    await admin.getByLabel('Company name').fill('Acme Ltd');
    await admin.getByLabel('Work email domains (comma-separated)').fill('acme.ng');
    await admin.getByLabel('Billing mode').selectOption('prepaid');
    await admin.getByLabel('Monthly fee (₦)').fill('50000');
    await admin.getByRole('button', { name: 'Create company' }).click();
    await expect(admin).toHaveURL(/\/admin\/companies\/[0-9a-f-]{36}/);
    await expect(admin.getByText('Company created.')).toBeVisible();
    const companyId = admin.url().match(/\/admin\/companies\/([0-9a-f-]{36})/)![1];

    await admin.getByLabel('Kind').selectOption('percent');
    await admin.getByLabel('Percent (1 to 100)').fill('50');
    await admin.getByRole('button', { name: 'Save rule' }).click();
    await expect(admin.getByText('Subsidy rule saved.')).toBeVisible();

    await admin.getByLabel('Phone number of the new company admin').fill('08000000005');
    await admin.getByRole('button', { name: 'Make company admin' }).click();
    await expect(admin.getByText('Company admin set.')).toBeVisible();
    await expect(admin.getByText('Members (1)')).toBeVisible();

    // 2. The company admin tops up ₦100,000 through the fake checkout.
    await login(driver, '08000000005');
    await driver.goto('/company/billing', { waitUntil: 'networkidle' });
    await driver.getByLabel('Top-up amount (₦)').fill('100000');
    await driver.getByRole('button', { name: 'Top up' }).click();
    await expect(driver).toHaveURL(/\/dev\/pay\/cp_/);
    await driver.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(driver).toHaveURL(/\/company\/billing\?reference=cp_/);
    await expect(driver.getByText(`${formatNaira(10_000_000)} added to your ride balance.`)).toBeVisible();
    await expect(driver.getByText('Ride balance').locator('..').getByText(formatNaira(10_000_000), { exact: true })).toBeVisible();

    // 3. The passenger joins with her work email; the code is read from the fake outbox.
    await login(passenger, '08000000006');
    await passenger.goto('/join', { waitUntil: 'networkidle' });
    await passenger.getByLabel('Your work email').fill('ada@acme.ng');
    await passenger.getByRole('button', { name: 'Email me a code' }).click();
    await expect(passenger.getByText('We emailed you a code. Enter it below.')).toBeVisible();
    const { data: mail, error: mailErr } = await db.from('fake_outbox').select('body')
      .eq('channel', 'email').eq('to_email', 'ada@acme.ng').order('id', { ascending: false }).limit(1).single();
    if (mailErr) throw mailErr;
    const emailCode = mail!.body.match(/\b\d{6}\b/)![0];
    await passenger.getByLabel('Code from your email').fill(emailCode);
    await passenger.getByRole('button', { name: 'Confirm code' }).click();
    await expect(passenger.getByText("You've joined the company.")).toBeVisible();
    await expect(passenger.getByText('Acme Ltd', { exact: true })).toBeVisible();
    const { data: member } = await db.from('company_members').select('company_id, role, joined_via')
      .eq('user_id', passengerId).eq('status', 'active').single();
    expect(member).toMatchObject({ company_id: companyId, role: 'staff', joined_via: 'email' });

    // 4. The driver posts a group-only trip departing 20 minutes from now (the only real-clock use).
    const dep = lagosParts(new Date(Date.now() + 20 * 60_000));
    await driver.goto('/drive/new', { waitUntil: 'networkidle' });
    for (const [query, name] of [['Gbagada', 'Gbagada Phase 2'], ['Yaba', 'Yaba (Sabo)'], ['Marina', 'Marina (CMS)']]) {
      await driver.getByLabel('Search places').fill(query);
      await driver.getByRole('button', { name: 'Search', exact: true }).click();
      await driver.getByRole('button', { name, exact: true }).click();
    }
    await driver.getByLabel('Departure time (Lagos)').fill(dep.time);
    await driver.getByLabel('One-off').check();
    await driver.getByLabel('Date', { exact: true }).fill(dep.date);
    await driver.getByLabel(/Seats offered/).fill('3');
    await driver.getByLabel(/Price per km per seat/).fill('40');
    await driver.getByLabel(/Instant: passengers book straight away/).check();
    await driver.getByLabel('Acme Ltd staff only').check();
    await driver.getByRole('button', { name: 'Post trip' }).click();
    await expect(driver).toHaveURL(/\/drive\?posted=1/);

    // The passenger finds it with "Company trips only", sees the company covering half and no booking fee, and pays the rest.
    await passenger.goto('/search', { waitUntil: 'networkidle' });
    await pickPlace(passenger, 'Search From', 'Gbagada', 'Gbagada Phase 2');
    await pickPlace(passenger, 'Search To', 'Marina', 'Marina (CMS)');
    await passenger.getByLabel('Date').fill(dep.date);
    await passenger.getByLabel('Company trips only').check();
    await passenger.getByRole('button', { name: 'Search', exact: true }).last().click();
    await expect(passenger.getByText('Bisi L.')).toBeVisible();
    await expect(passenger.getByText('Acme Ltd staff')).toBeVisible();
    await passenger.getByRole('link', { name: 'View ride' }).click();
    await expect(passenger.getByText('Booking fee').locator('..').getByText(formatNaira(0), { exact: true })).toBeVisible();
    await passenger.getByRole('link', { name: 'Book this ride' }).click();
    await expect(passenger.getByRole('heading', { name: 'Checkout' })).toBeVisible();
    await expect(passenger.getByText(/^Acme Ltd covers ₦/)).toBeVisible();
    await expect(passenger.getByText(`+ ${formatNaira(0)} fee`)).toBeVisible();
    await passenger.getByRole('button', { name: /^Pay ₦/ }).click();
    await expect(passenger).toHaveURL(/\/dev\/pay\//);
    await passenger.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(passenger).toHaveURL(/\/bookings\/return/);
    await expect(passenger.getByText('Your rides are confirmed.')).toBeVisible();

    const { data: booking } = await db.from('bookings')
      .select('id, seat_price_kobo, subsidy_kobo, booking_fee_kobo').eq('passenger_id', passengerId).single();
    const bookingId = booking!.id;
    expect(booking!.booking_fee_kobo).toBe(0);
    expect(booking!.subsidy_kobo).toBe(Math.floor(booking!.seat_price_kobo / 2));
    expect(booking!.subsidy_kobo).toBeGreaterThan(0);

    // 5. A logged-out visitor searching the same route does not see the group trip.
    await out.goto('/search', { waitUntil: 'networkidle' });
    await pickPlace(out, 'Search From', 'Gbagada', 'Gbagada Phase 2');
    await pickPlace(out, 'Search To', 'Marina', 'Marina (CMS)');
    await out.getByLabel('Date').fill(dep.date);
    await out.getByRole('button', { name: 'Search', exact: true }).last().click();
    await expect(out.getByText('No rides found')).toBeVisible();
    await expect(out.getByText('Bisi L.')).toHaveCount(0);

    // 6. The trip runs: start, board, drop off (as in phase3.spec.ts).
    await passenger.goto('/bookings');
    await passenger.getByRole('link', { name: 'Trip day view' }).click();
    await expect(passenger).toHaveURL(new RegExp(`/rides/${bookingId}$`));
    await expect(passenger.getByText('Your boarding code')).toBeVisible();
    const code = (await passenger.locator('p.text-5xl').innerText()).trim();
    expect(code).toMatch(/^\d{4}$/);

    await driver.goto('/drive');
    await driver.getByRole('link', { name: /Gbagada Phase 2/ }).click();
    await driver.getByRole('link', { name: 'Run this trip' }).click();
    await expect(driver).toHaveURL(/\/run\?i=/);
    await driver.getByRole('button', { name: 'Start trip' }).click();
    await expect(driver.getByRole('button', { name: 'End trip' })).toBeVisible();
    await driver.getByRole('button', { name: 'Arrived at Gbagada Phase 2' }).click();
    await expect(driver.getByText('Checked in.')).toBeVisible({ timeout: 20_000 });
    await driver.getByLabel('Boarding code').fill(code);
    await driver.getByRole('button', { name: 'Board', exact: true }).click();
    await expect(driver.getByText('Ada O. is on board.')).toBeVisible();
    await driverCtx.setGeolocation(MARINA);
    await driver.getByRole('button', { name: 'Dropped off' }).click();
    await expect(driver.getByText('Trip complete.')).toBeVisible();

    // 7. Settlement at +3 h: the driver earns the full seat price; the company sees and exports the ride.
    const { error: pmErr } = await db.from('policy_settings').update({ payout_min_kobo: 100 }).eq('id', 1);
    if (pmErr) throw pmErr;
    const at = new Date(Date.now() + 3 * 3_600_000).toISOString();
    execFileSync('pnpm', ['exec', 'tsx', '--conditions', 'react-server', 'tests/e2e/helpers/run-jobs-at.ts', at], { stdio: 'inherit' });
    await driver.goto('/drive/earnings');
    const row = driver.locator('main li').filter({ hasText: 'Ada O.' });
    await expect(row).toContainText(formatNaira(booking!.seat_price_kobo));
    await expect(row).toContainText('Paid out');

    await driver.goto('/company/rides', { waitUntil: 'networkidle' });
    const ride = driver.locator('main li').filter({ hasText: 'Ada' });
    await expect(ride).toHaveCount(1);
    await expect(ride).toContainText('Gbagada Phase 2');
    await expect(ride).toContainText(formatNaira(booking!.seat_price_kobo));
    await expect(ride).toContainText(formatNaira(booking!.subsidy_kobo));
    const download = driver.waitForEvent('download');
    await driver.getByRole('link', { name: 'Download CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.csv$/);
    const { readFile } = await import('node:fs/promises');
    const csv = (await readFile((await file.path())!, 'utf8')).trim().split(/\r?\n/);
    expect(csv).toHaveLength(2); // header + one ride
    expect(csv[1]).toContain('Ada');
  } finally {
    await db.from('policy_settings').update({ payout_min_kobo: originalPayoutMin }).eq('id', 1);
    for (const c of contexts) await c.close();
  }
});
