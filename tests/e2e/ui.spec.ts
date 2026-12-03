import { test, expect, type Page } from '@playwright/test';
import { deleteE2eUsers, localServiceClient } from './local-guard';

const DRIVER_PHONE = '+2348000000005';
const PASSENGER_PHONE = '+2348000000006';

async function seedUser(phone: string, first: string, last: string, driver = false) {
  const db = localServiceClient();
  const { data, error } = await db.auth.admin.createUser({ phone: phone.replace(/^\+/, ''), phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  const { error: e1 } = await db.from('profiles').update({
    first_name: first, last_name: last, date_of_birth: '1992-04-01', gender: 'female', verification_status: 'verified', status: 'active',
  }).eq('id', data.user.id);
  if (e1) throw e1;
  if (driver) {
    const { error: e2 } = await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: 'E2E123XY', make: 'Honda', model: 'Civic', colour: 'Blue', seats: 4,
      bank_code: '058', bank_account_number: '0123456789', bank_account_name: 'BISI LAWAL', bank_verified_at: new Date().toISOString(),
    });
    if (e2) throw e2;
  }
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

function lagosParts(d: Date): { date: string; time: string } {
  const iso = new Date(d.getTime() + 3_600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

async function noOverflow(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'networkidle' });
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `horizontal overflow on ${path}`).toBeLessThanOrEqual(cw);
}

/** After scrolling to the bottom, the control must sit fully above the bottom nav. */
async function expectAboveNav(page: Page, target: ReturnType<Page['locator']>) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  const nav = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  expect(box).not.toBeNull();
  expect(nav).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y);
}

test('layout: no overflow at 360px, signed-out shell, bottom nav, sticky bars clear', async ({ browser }) => {
  test.setTimeout(240_000);
  await deleteE2eUsers();
  await seedUser(DRIVER_PHONE, 'Bisi', 'Lawal', true);
  await seedUser(PASSENGER_PHONE, 'Ada', 'Okafor');

  const ctxOpts = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true } as const;
  const driverCtx = await browser.newContext(ctxOpts);
  const passengerCtx = await browser.newContext(ctxOpts);
  const outCtx = await browser.newContext(ctxOpts);
  let uiCompanyId: string | null = null;
  try {
    const driver = await driverCtx.newPage();
    const passenger = await passengerCtx.newPage();
    const out = await outCtx.newPage();

    // A one-off instant-book trip leaving soon.
    const dep = lagosParts(new Date(Date.now() + 20 * 60_000));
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

    // Passenger finds the trip.
    await login(passenger, '08000000006');
    await passenger.goto('/search', { waitUntil: 'networkidle' });
    await pickPlace(passenger, 'Search From', 'Gbagada', 'Gbagada Phase 2');
    await pickPlace(passenger, 'Search To', 'Marina', 'Marina (CMS)');
    await passenger.getByLabel('Date').fill(dep.date);
    await passenger.getByRole('button', { name: 'Search', exact: true }).last().click();
    await expect(passenger.getByText('Bisi L.')).toBeVisible();
    const tripHref = await passenger.getByRole('link', { name: 'View ride' }).getAttribute('href');
    expect(tripHref).toMatch(/^\/trips\//);

    // Signed-out pages: no horizontal overflow, Log in link, no bottom nav.
    for (const p of ['/', '/search', '/login']) await noOverflow(out, p);
    for (const p of ['/', '/search', tripHref!]) {
      await out.goto(p, { waitUntil: 'networkidle' });
      await expect(out.getByRole('link', { name: 'Log in', exact: true })).toBeVisible();
      await expect(out.locator('nav[aria-label="Main"]')).toHaveCount(0);
    }

    // Signed-in pages: no overflow.
    for (const p of ['/profile', '/bookings', '/messages', '/join']) await noOverflow(passenger, p);
    await noOverflow(driver, '/drive');

    // Company pages: make the driver the admin of a throwaway company (removed again in `finally`).
    const db = localServiceClient();
    const { data: drv } = await db.from('driver_applications').select('user_id').eq('plate', 'E2E123XY').single();
    const { data: co, error: coErr } = await db.from('companies')
      .insert({ name: 'UI Layout Co', billing_mode: 'prepaid', monthly_fee_kobo: 0 }).select('id').single();
    if (coErr) throw coErr;
    uiCompanyId = co!.id;
    const { error: memErr } = await db.from('company_members')
      .insert({ company_id: uiCompanyId, user_id: drv!.user_id, role: 'admin', joined_via: 'admin' });
    if (memErr) throw memErr;
    for (const p of ['/company', '/company/billing']) await noOverflow(driver, p);

    // Bottom nav.
    await passenger.goto('/bookings', { waitUntil: 'networkidle' });
    // The md+ app-bar copy is display:none on phones, so the role query finds only the bottom nav.
    const nav = passenger.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: 'My trips' })).toHaveAttribute('aria-current', 'page');

    // Pay is clear of the nav on checkout.
    await passenger.goto(tripHref!, { waitUntil: 'networkidle' });
    await passenger.getByRole('link', { name: 'Book this ride' }).click();
    await expect(passenger.getByRole('heading', { name: 'Checkout' })).toBeVisible();
    await expectAboveNav(passenger, passenger.getByRole('button', { name: /^Pay ₦/ }));
    await passenger.getByRole('button', { name: /^Pay ₦/ }).click();
    await expect(passenger).toHaveURL(/\/dev\/pay\//);
    await passenger.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(passenger).toHaveURL(/\/bookings\/return/);
    await expect(passenger.getByText('Your rides are confirmed.')).toBeVisible();

    // Emergency is clear of the nav on a confirmed ride.
    await passenger.goto('/bookings', { waitUntil: 'networkidle' });
    await passenger.getByRole('link', { name: 'Trip day view' }).click();
    await expect(passenger).toHaveURL(/\/rides\//);
    await expectAboveNav(passenger, passenger.getByRole('button', { name: 'Emergency' }));
  } finally {
    if (uiCompanyId) {
      const db = localServiceClient();
      await db.from('company_members').delete().eq('company_id', uiCompanyId);
      await db.from('company_subsidy_rules').delete().eq('company_id', uiCompanyId);
      await db.from('companies').delete().eq('id', uiCompanyId);
    }
    await Promise.all([driverCtx.close(), passengerCtx.close(), outCtx.close()]);
  }
});

test('log out: ends the session and protects signed-in pages', async ({ browser }) => {
  await deleteE2eUsers();
  await seedUser(PASSENGER_PHONE, 'Ada', 'Okafor');
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  try {
    const page = await ctx.newPage();
    await login(page, '08000000006');
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('link', { name: 'Log in', exact: true })).toBeVisible();
    await page.goto('/profile', { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(/\/login/);
  } finally {
    await ctx.close();
  }
});

test('an unavailable ride (e.g. a group trip opened by a non-member) shows the friendly message', async ({ page }) => {
  await page.goto('/trips/00000000-0000-0000-0000-000000000000?p=0&d=1');
  await expect(page.getByText("This ride isn't available.")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Find a ride' }).first()).toBeVisible();
});
