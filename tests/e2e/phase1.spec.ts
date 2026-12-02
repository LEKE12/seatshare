import { test, expect, devices, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

test('login with a test phone number lands on /profile', async ({ page }) => {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill('08000000001');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText('+2348000000001')).toBeVisible();
});

test('invalid phone shows guidance', async ({ page }) => {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill('12345');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText('Enter a Nigerian mobile number, e.g. 0803 123 4567')).toBeVisible();
});

test('unauthenticated /profile redirects to login with next', async ({ page }) => {
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login\?next=%2Fprofile$/);
});

test('consent then NIN + selfie verification shows a verified profile', async ({ page }) => {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill('08000000004');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);

  await page.goto('/onboarding/consent', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'I agree' }).click();
  await expect(page).toHaveURL(/\/onboarding\/verify$/);
  await page.getByLabel('NIN (11 digits)').fill('12345678901');
  await page.getByLabel('Selfie').setInputFiles('tests/e2e/fixtures/selfie.jpg');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText('Adaeze Okafor')).toBeVisible();
  await expect(page.getByText('Verified', { exact: true })).toBeVisible();
});

async function login(page: Page, phone: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);
}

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

test('driver applies, admin approves, non-admin gets 404', async ({ browser }) => {
  test.setTimeout(120_000);
  const driverCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const adminCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const driver = await driverCtx.newPage();
  const admin = await adminCtx.newPage();

  // Driver: login, consent, verify.
  await login(driver, '08000000002');
  await driver.goto('/onboarding/consent', { waitUntil: 'networkidle' });
  await driver.getByRole('button', { name: 'I agree' }).click();
  await expect(driver).toHaveURL(/\/onboarding\/verify$/);
  await driver.getByLabel('NIN (11 digits)').fill('12345678902');
  await driver.getByLabel('Selfie').setInputFiles('tests/e2e/fixtures/selfie.jpg');
  await driver.getByRole('button', { name: 'Verify' }).click();
  await expect(driver).toHaveURL(/\/profile$/);
  await expect(driver.getByText('Tunde Bakare')).toBeVisible();

  // Driver application.
  await driver.goto('/driver/apply', { waitUntil: 'networkidle' });
  await driver.getByLabel('Licence number').fill('ABC12345678');
  await driver.getByRole('button', { name: 'Check licence' }).click();
  await expect(driver.locator('#licence').getByRole('status')).toHaveText('Saved.');

  await driver.getByLabel('Plate number').fill('kja-123 ab');
  await driver.getByLabel('Make').fill('Toyota');
  await driver.getByLabel('Model').fill('Corolla');
  await driver.getByLabel('Colour').fill('Silver');
  await driver.getByLabel('Year').fill('2018');
  await driver.getByLabel('Seats (including driver)').fill('4');
  await driver.getByRole('button', { name: 'Save vehicle' }).click();
  await expect(driver.locator('#vehicle').getByRole('status')).toHaveText('Saved.');

  const docs = [
    ['Car front photo', 'car.jpg'],
    ['Car back photo', 'car.jpg'],
    ['Car interior photo', 'car.jpg'],
    ['Vehicle papers', 'papers.pdf'],
    ['Insurance', 'papers.pdf'],
  ] as const;
  for (const [label, file] of docs) {
    const form = driver.locator('#documents form').filter({ hasText: label });
    await form.locator('input[type=file]').setInputFiles(`tests/e2e/fixtures/${file}`);
    await form.getByRole('button', { name: /Upload|Replace/ }).click();
    await expect(form.getByText('(uploaded)')).toBeVisible();
  }

  await driver.locator('#bank select').selectOption('058');
  await driver.locator('#bank').getByLabel('Account number').fill('0234567890');
  await driver.getByRole('button', { name: 'Check account' }).click();
  await expect(driver.getByText('Verified: BAKARE TUNDE')).toBeVisible();

  await driver.getByRole('button', { name: 'Submit application' }).click();
  await expect(driver).toHaveURL(/\/driver\/status$/);
  await expect(driver.getByText('Under review')).toBeVisible();

  // Non-admin cannot see the admin area.
  const res = await driver.goto('/admin/drivers');
  expect(res?.status()).toBe(404);

  // Admin: log in once so the profile exists, grant admin, review.
  await login(admin, '08000000003');
  const { data, error } = await serviceClient()
    .from('profiles').update({ is_admin: true }).eq('phone', '+2348000000003').select('id');
  expect(error).toBeNull();
  expect(data).toHaveLength(1);

  await admin.goto('/admin/drivers');
  await admin.getByRole('link', { name: /Tunde Bakare/ }).click();
  await expect(admin.getByRole('heading', { name: 'Tunde Bakare' })).toBeVisible();
  await expect(admin.getByText('KJA123AB')).toBeVisible();
  for (const name of [
    'Owner name on vehicle papers matches NIN name',
    'Insurance certificate is current',
    'Photos show the same car and plate',
  ]) await admin.getByLabel(name).check();
  await admin.getByRole('button', { name: 'Approve' }).click();
  await expect(admin).toHaveURL(/\/admin\/drivers\?done=approved/);
  await expect(admin.getByText('Application approved.')).toBeVisible();

  // Driver sees the outcome.
  await driver.goto('/driver/status');
  await expect(driver.getByText('Approved.')).toBeVisible();

  await driverCtx.close();
  await adminCtx.close();
});
