import { test, expect, devices, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DRIVER_PHONE = '+2348000000005';
const PASSENGER_PHONE = '+2348000000006';

function serviceClient() {
  const env: Record<string, string> = {};
  for (const line of readFileSync('.env.test', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** A verified user (and optionally an approved driver) created through the admin API. */
async function seedUser(phone: string, first: string, last: string, driver?: { seats: number }) {
  const db = serviceClient();
  const { data, error } = await db.auth.admin.createUser({ phone: phone.replace(/^\+/, ''), phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  const { error: e1 } = await db.from('profiles').update({
    first_name: first, last_name: last, date_of_birth: '1992-04-01', gender: 'female', verification_status: 'verified',
  }).eq('id', data.user.id);
  if (e1) throw e1;
  if (driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: 'E2E123XY', make: 'Honda', model: 'Civic', colour: 'Blue', seats: driver.seats,
    });
    if (e2) throw e2;
  }
}

/** The next weekday after today, by the Lagos clock (UTC+1, no DST), as YYYY-MM-DD. */
function nextWeekdayInLagos(): string {
  const lagosNow = new Date(Date.now() + 3_600_000);
  const d = new Date(Date.UTC(lagosNow.getUTCFullYear(), lagosNow.getUTCMonth(), lagosNow.getUTCDate()));
  do d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()));
  return d.toISOString().slice(0, 10);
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

test('driver posts, passenger books a week and chats, driver sees the booking', async ({ browser }) => {
  test.setTimeout(240_000);
  const date = nextWeekdayInLagos();
  await seedUser(DRIVER_PHONE, 'Bisi', 'Lawal', { seats: 5 });
  await seedUser(PASSENGER_PHONE, 'Ada', 'Okafor');

  const driverCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const passengerCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const driver = await driverCtx.newPage();
  const passenger = await passengerCtx.newPage();

  // Driver posts a repeating Mon-Fri trip.
  await login(driver, '08000000005');
  await driver.goto('/drive/new', { waitUntil: 'networkidle' });
  for (const [query, name] of [['Gbagada', 'Gbagada Phase 2'], ['Yaba', 'Yaba (Sabo)'], ['Marina', 'Marina (CMS)']]) {
    await driver.getByLabel('Search places').fill(query);
    await driver.getByRole('button', { name: 'Search', exact: true }).click();
    await driver.getByRole('button', { name, exact: true }).click();
  }
  await driver.getByLabel('Departure time (Lagos)').fill('06:45');
  await driver.getByLabel('Start date').fill(date);
  await driver.getByLabel(/Seats offered/).fill('3');
  await driver.getByLabel(/Price per km per seat/).fill('40');
  await driver.getByRole('button', { name: 'Post trip' }).click();
  await expect(driver).toHaveURL(/\/drive\?posted=1/);
  await expect(driver.getByText('Gbagada Phase 2 → Yaba (Sabo) → Marina (CMS)')).toBeVisible();

  // Passenger searches, books a week and pays through the fake checkout.
  await login(passenger, '08000000006');
  await passenger.goto('/search', { waitUntil: 'networkidle' });
  await pickPlace(passenger, 'Search From', 'Gbagada', 'Gbagada Phase 2');
  await pickPlace(passenger, 'Search To', 'Marina', 'Marina (CMS)');
  await passenger.getByLabel('Date').fill(date);
  await passenger.getByLabel('Time (optional)').fill('06:45');
  await passenger.getByRole('button', { name: 'Search', exact: true }).last().click();
  await expect(passenger.getByText('Bisi L.')).toBeVisible();
  await expect(passenger.getByText(/₦[\d,]+ per seat/)).toBeVisible();
  await passenger.getByRole('link', { name: 'View ride' }).click();
  await passenger.getByRole('link', { name: 'Book 1 week' }).click();
  await expect(passenger.getByRole('heading', { name: 'Checkout' })).toBeVisible();

  const lines = passenger.locator('main > ul > li');
  const rides = await lines.count();
  expect(rides).toBeGreaterThanOrEqual(1);
  expect(rides).toBeLessThanOrEqual(5);
  await expect(passenger.getByText(/^Total ₦/)).toBeVisible();
  await passenger.getByRole('button', { name: /^Pay ₦/ }).click();
  await expect(passenger).toHaveURL(/\/dev\/pay\//);
  await passenger.getByRole('button', { name: 'Pay (test)' }).click();
  await expect(passenger).toHaveURL(/\/bookings\/return/);
  await expect(passenger.getByText('Your rides are confirmed.')).toBeVisible();
  await expect(passenger.locator('main ul li')).toHaveCount(rides);

  await passenger.goto('/bookings');
  await expect(passenger.getByRole('button', { name: 'Message driver' })).toHaveCount(rides);

  // Chat: the phone number is masked.
  await passenger.getByRole('button', { name: 'Message driver' }).first().click();
  await expect(passenger).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
  await passenger.getByLabel('Message').fill('Call me on 0803 123 4567');
  await passenger.getByRole('button', { name: 'Send' }).click();
  await expect(passenger.getByText('[number hidden]')).toBeVisible();
  await expect(passenger.getByText('For your safety, keep chat and payment in SeatShare', { exact: false }).first()).toBeVisible();

  // Driver sees the passenger on the first instance and reads the masked message.
  await driver.goto('/drive');
  await driver.getByRole('link', { name: /Gbagada Phase 2/ }).click();
  await expect(driver).toHaveURL(/\/drive\/trips\/[0-9a-f-]{36}$/);
  await expect(driver.getByText('Ada O.').first()).toBeVisible();
  await expect(driver.getByText('Ada O.')).toHaveCount(rides);
  await expect(driver.getByText('Gbagada Phase 2 → Marina (CMS)').first()).toBeVisible();
  await driver.getByRole('link', { name: 'Open conversation' }).first().click();
  await expect(driver).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
  await expect(driver.getByText('[number hidden]')).toBeVisible();

  await driverCtx.close();
  await passengerCtx.close();
});
