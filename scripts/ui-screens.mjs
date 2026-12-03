// Usage: node scripts/ui-screens.mjs <outDir> <phone|-> <path>...
// Logs in as the demo phone (or stays signed out with "-"), screenshots each path at 375x780.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [outDir, phone, ...paths] = process.argv.slice(2);
if (!outDir || !phone || paths.length === 0) {
  console.error('usage: ui-screens.mjs <outDir> <phone|-> <path>...');
  process.exit(2);
}
const base = process.env.BASE_URL ?? 'http://localhost:3000';
mkdirSync(outDir, { recursive: true });
const pre = '/opt/pw-browsers/chromium';
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? (existsSync(pre) ? pre : undefined) });
const context = await browser.newContext({ viewport: { width: 375, height: 780 }, deviceScaleFactor: 1 });
const page = await context.newPage();

if (phone !== '-') {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

for (const p of paths) {
  await page.goto(`${base}${p}`, { waitUntil: 'networkidle' });
  const slug = (p.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/-+$/, '') || 'home') + (phone === '-' ? '-out' : '');
  await page.screenshot({ path: join(outDir, `${slug}.png`), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  if (overflow) console.log(`OVERFLOW ${p}`);
  console.log(`saved ${slug}.png`);
}
await browser.close();
