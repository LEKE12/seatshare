import { test, expect } from '@playwright/test';
import { deleteE2eUsers, localServiceClient } from './local-guard';

const PHONE = '+2348000000004';

test.beforeAll(async () => {
  await deleteE2eUsers();
  const db = localServiceClient();
  const { data, error } = await db.auth.admin.createUser({ phone: PHONE.replace(/^\+/, ''), phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female',
    verification_status: 'verified', status: 'active', is_admin: true,
  }).eq('id', data.user.id).throwOnError();
});
test.afterAll(async () => {
  await localServiceClient().from('pricing_settings').update({ booking_fee_kobo: 10000, band_min_pct: 70, band_max_pct: 120 }).eq('id', 1).throwOnError();
});

test('settings keep the saved and the typed values', async ({ page }) => {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill(PHONE);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);

  await page.goto('/admin/settings', { waitUntil: 'networkidle' });
  const fee = page.getByLabel('Booking fee (₦)');
  await fee.fill('150');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(fee).toHaveValue('150');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByLabel('Booking fee (₦)')).toHaveValue('150');

  await page.getByLabel(/Lowest price a driver can set/).fill('90');
  await page.getByLabel(/Highest price a driver can set/).fill('80');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByText('Check the values: Max band must be at least Min band.')).toBeVisible();
  await expect(page.getByLabel(/Lowest price a driver can set/)).toHaveValue('90');
  await expect(page.getByLabel(/Highest price a driver can set/)).toHaveValue('80');
});
