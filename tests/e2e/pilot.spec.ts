import { test, expect, type Page } from '@playwright/test';
import { deleteE2eUsers, localServiceClient } from './local-guard';

const ADMIN_PHONE = '+2348000000004';
const SPARE_PHONE = '+2348000000006';

async function seed(phone: string, first: string, isAdmin: boolean) {
  const db = localServiceClient();
  const { data, error } = await db.auth.admin.createUser({ phone: phone.replace(/^\+/, ''), phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  await db.from('profiles').update({
    first_name: first, last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female',
    verification_status: 'verified', status: 'active', is_admin: isAdmin,
  }).eq('id', data.user.id).throwOnError();
}

async function login(page: Page, phone: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/profile$/);
}

test.beforeAll(async () => {
  await deleteE2eUsers();
  await localServiceClient().from('search_events').delete().gte('id', 0).throwOnError();
  await seed(ADMIN_PHONE, 'Ada', true);
  await seed(SPARE_PHONE, 'Bola', false);
});
test.afterAll(async () => {
  await localServiceClient().from('search_events').delete().gte('id', 0);
});

test('search shows on admin routes', async ({ browser }) => {
  const passenger = await (await browser.newContext()).newPage();
  await login(passenger, SPARE_PHONE);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await passenger.goto(`/search?from=gbagada-2&to=marina&date=${tomorrow}`, { waitUntil: 'networkidle' });
  await expect.poll(async () => (await localServiceClient().from('search_events').select('id')).data?.length).toBe(1);
  // A non-admin gets 403 from the export.
  expect((await passenger.request.get('/admin/routes/export')).status()).toBe(403);
  // So does a signed-out visitor.
  const anon = await browser.newContext();
  expect((await anon.request.get('/admin/routes/export')).status()).toBe(403);

  const admin = await (await browser.newContext()).newPage();
  await login(admin, ADMIN_PHONE);
  await admin.goto('/admin/routes', { waitUntil: 'networkidle' });
  const row = admin.getByRole('row', { name: /Gbagada → Marina/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole('cell').nth(6)).toHaveText('1');

  const href = await admin.getByRole('link', { name: 'Download CSV' }).getAttribute('href');
  const res = await admin.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/csv');
  expect(await res.text()).toContain('Gbagada → Marina,0,0,0,,1,1,0,1');
});
