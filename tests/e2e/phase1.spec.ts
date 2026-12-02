import { test, expect } from '@playwright/test';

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
  await page.getByLabel('Phone number').fill('08000000002');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);

  await page.goto('/onboarding/consent', { waitUntil: 'networkidle' });
  // Re-runs against a non-reset database land straight on /profile (already verified).
  if (!/\/profile$/.test(page.url())) {
    await page.getByRole('button', { name: 'I agree' }).click();
    await expect(page).toHaveURL(/\/onboarding\/verify$/);
    await page.getByLabel('NIN (11 digits)').fill('12345678901');
    await page.getByLabel('Selfie').setInputFiles('tests/e2e/fixtures/selfie.jpg');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page).toHaveURL(/\/profile$/);
  }
  await expect(page.getByText('Adaeze Okafor')).toBeVisible();
  await expect(page.getByText('Verified', { exact: true })).toBeVisible();
});
