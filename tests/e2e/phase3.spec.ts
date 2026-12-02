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

test('trip day: start, share, board, drop off, rate, payout and emergency', async ({ browser }) => {
  test.setTimeout(420_000);
  // Phase 2 uses the same phones: start from a clean slate.
  await deleteE2eUsers();
  const db = localServiceClient();
  await seedUser(DRIVER_PHONE, 'Bisi', 'Lawal', { driver: true });
  const passengerId = await seedUser(PASSENGER_PHONE, 'Ada', 'Okafor');
  await seedUser(ADMIN_PHONE, 'Tola', 'Admin', { admin: true });

  const driverCtx = await localContext(browser, GBAGADA);
  const passengerCtx = await localContext(browser, GBAGADA);
  // Chromium's emulated geolocation leaves one-shot getCurrentPosition() calls hanging while a watch is open
  // (the run screen always has one), so answer them with the watch's latest fix.
  await driverCtx.addInitScript(() => {
    const g = navigator.geolocation;
    const w = window as unknown as { __fix?: GeolocationPosition };
    const watch = g.watchPosition.bind(g);
    const once = g.getCurrentPosition.bind(g);
    g.watchPosition = (ok, fail, opts) => watch((p) => { w.__fix = p; ok(p); }, fail, opts);
    g.getCurrentPosition = (ok, fail, opts) => (w.__fix ? ok(w.__fix) : once(ok, fail, opts));
  });
  const adminCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const driver = await driverCtx.newPage();
  const passenger = await passengerCtx.newPage();
  const admin = await adminCtx.newPage();
  const contexts: BrowserContext[] = [driverCtx, passengerCtx, adminCtx];

  const { data: policy } = await db.from('policy_settings').select('payout_min_kobo').eq('id', 1).single();
  const originalPayoutMin = policy!.payout_min_kobo;
  try {
    // 1. The driver posts a one-off trip departing 20 minutes from now (the only real-clock use).
    const departure = new Date(Date.now() + 20 * 60_000);
    const dep = lagosParts(departure);
    await login(driver, '08000000005');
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
    await driver.getByRole('button', { name: 'Post trip' }).click();
    await expect(driver).toHaveURL(/\/drive\?posted=1/);

    // 2. The passenger books and pays, then sees the trip-day view with a 4-digit boarding code.
    await login(passenger, '08000000006');
    await passenger.goto('/search', { waitUntil: 'networkidle' });
    await pickPlace(passenger, 'Search From', 'Gbagada', 'Gbagada Phase 2');
    await pickPlace(passenger, 'Search To', 'Marina', 'Marina (CMS)');
    await passenger.getByLabel('Date').fill(dep.date);
    await passenger.getByRole('button', { name: 'Search', exact: true }).last().click();
    await expect(passenger.getByText('Bisi L.')).toBeVisible();
    await passenger.getByRole('link', { name: 'View ride' }).click();
    await passenger.getByRole('link', { name: 'Book this ride' }).click();
    await expect(passenger.getByRole('heading', { name: 'Checkout' })).toBeVisible();
    await passenger.getByRole('button', { name: /^Pay ₦/ }).click();
    await expect(passenger).toHaveURL(/\/dev\/pay\//);
    await passenger.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(passenger).toHaveURL(/\/bookings\/return/);
    await expect(passenger.getByText('Your rides are confirmed.')).toBeVisible();

    const { data: booking } = await db.from('bookings').select('id, seat_price_kobo').eq('passenger_id', passengerId).single();
    const bookingId = booking!.id;
    await passenger.goto('/bookings');
    await passenger.getByRole('link', { name: 'Trip day view' }).click();
    await expect(passenger).toHaveURL(new RegExp(`/rides/${bookingId}$`));
    await expect(passenger.getByText('Your boarding code')).toBeVisible();
    const code = (await passenger.locator('p.text-4xl').innerText()).trim();
    expect(code).toMatch(/^\d{4}$/);

    // 3. The passenger adds an emergency contact and creates a share link; a logged-out visitor sees it.
    await passenger.goto('/profile/emergency-contacts');
    await passenger.getByLabel('Name').fill('Mum');
    await passenger.getByLabel('Phone').fill('08031234567');
    await passenger.getByRole('button', { name: 'Add contact' }).click();
    await expect(passenger.getByText(/Mum · /)).toBeVisible();
    await passenger.goto(`/rides/${bookingId}`);
    await passenger.getByRole('button', { name: 'Share live trip' }).click();
    await expect(passenger.getByRole('status').filter({ hasText: /Link copied|\/share\// })).toBeVisible();
    const { data: link } = await db.from('share_links').select('token').eq('booking_id', bookingId).single();
    const sharePath = `/share/${link!.token}`;

    const visitorCtx = await browser.newContext({ ...devices['Pixel 7'] });
    contexts.push(visitorCtx);
    const visitor = await visitorCtx.newPage();
    await visitor.goto(sharePath);
    await expect(visitor.getByText('Bisi L.')).toBeVisible();
    await expect(visitor.getByText('E2E123XY')).toBeVisible();
    await expect(visitor.getByText("Waiting for the driver's location")).toBeVisible();

    // 4. The driver opens the run screen and starts the trip at the Gbagada stop.
    await driver.goto('/drive');
    await driver.getByRole('link', { name: /Gbagada Phase 2/ }).click();
    await driver.getByRole('link', { name: 'Run this trip' }).click();
    await expect(driver).toHaveURL(/\/run\?i=/);
    await driver.getByRole('button', { name: 'Start trip' }).click();
    
    await expect(driver.getByRole('button', { name: 'End trip' })).toBeVisible();
    // The share page polls every ~15 s.
    await expect(visitor.getByText('Live · near Gbagada Phase 2')).toBeVisible({ timeout: 60_000 });

    // 5. Check in at the stop, enter the passenger's code, see the passenger board.
    await driver.getByRole('button', { name: 'Arrived at Gbagada Phase 2' }).click();
    await expect(driver.getByText('Checked in.')).toBeVisible({ timeout: 20_000 });
    await driver.getByLabel('Boarding code').fill(code);
    await driver.getByRole('button', { name: 'Board', exact: true }).click();
    await expect(driver.getByText('Ada O. is on board.')).toBeVisible();

    // Mid-trip, the passenger raises an emergency alert (shown to the admin in step 9).
    await passenger.goto(`/rides/${bookingId}`);
    await passenger.getByRole('button', { name: 'Emergency' }).click();
    await passenger.getByRole('button', { name: 'Alert my contacts and SeatShare' }).click();
    await expect(passenger.getByText('We alerted 1 of your contacts and SeatShare.')).toBeVisible({ timeout: 20_000 });

    // 6. Move to Marina, drop off; the trip ends.
    await driverCtx.setGeolocation(MARINA);
    await driver.getByRole('button', { name: 'Dropped off' }).click();
    await expect(driver.getByText('Trip complete.')).toBeVisible();
    await expect(visitor.getByText('Trip ended')).toBeVisible({ timeout: 60_000 });

    // 7. Ratings, both ways.
    await passenger.goto(`/rides/${bookingId}`);
    await passenger.getByRole('link', { name: 'Rate your ride' }).click();
    await expect(passenger).toHaveURL(new RegExp(`/rate/${bookingId}$`));
    await expect(passenger.getByRole('heading', { name: 'Rate Bisi L.' })).toBeVisible();
    await passenger.getByLabel('5', { exact: true }).check();
    await passenger.getByLabel('On time').check();
    await passenger.getByRole('button', { name: 'Submit rating' }).click();
    await expect(passenger.getByText('Thanks for rating.')).toBeVisible();

    await driver.goto(`/rate/${bookingId}`);
    await expect(driver.getByRole('heading', { name: 'Rate Ada O.' })).toBeVisible();
    await driver.getByLabel('5', { exact: true }).check();
    await driver.getByRole('button', { name: 'Submit rating' }).click();
    await expect(driver.getByText('Thanks for rating.')).toBeVisible();

    // 8. Settlement: release and payout run at an explicit now. The e2e seat price is below the ₦1,000
    // payout minimum, so lower it for this run (restored below and in global teardown).
    expect(booking!.seat_price_kobo).toBeGreaterThan(0);
    const { error: pmErr } = await db.from('policy_settings').update({ payout_min_kobo: 100 }).eq('id', 1);
    if (pmErr) throw pmErr;
    const at = new Date(Date.now() + 3 * 3_600_000).toISOString();
    execFileSync('pnpm', ['exec', 'tsx', '--conditions', 'react-server', 'tests/e2e/helpers/run-jobs-at.ts', at], { stdio: 'inherit' });
    await driver.goto('/drive/earnings');
    const row = driver.locator('main li').filter({ hasText: 'Ada O.' });
    await expect(row).toContainText(formatNaira(booking!.seat_price_kobo));
    await expect(row).toContainText('Paid out');

    // 9. The admin sees the passenger's alert (raised mid-trip) and resolves it.
    await login(admin, '08000000004');
    await admin.goto('/admin/alerts');
    const alert = admin.locator('li').filter({ hasText: 'Ada O.' });
    await expect(alert).toContainText('open');
    await alert.getByLabel('Note').fill('Called the passenger, she is fine');
    await alert.getByRole('button', { name: 'Resolve' }).click();
    await expect(admin.getByText('Resolved.')).toBeVisible();
    await expect(admin.locator('li').filter({ hasText: 'Ada O.' })).toContainText('resolved');
    await expect(admin.getByText('Note: Called the passenger, she is fine')).toBeVisible();
  } finally {
    await db.from('policy_settings').update({ payout_min_kobo: originalPayoutMin }).eq('id', 1);
    for (const c of contexts) await c.close();
  }
});
