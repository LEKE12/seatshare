// Usage: node scripts/ui-screens.mjs [--scale N] <outDir> <phone|-> <path|name=path>...
// Logs in as the demo phone (or stays signed out with "-"), screenshots each path at 375x780.
// --scale sets deviceScaleFactor (default 1). "name=/path" saves the file as name.png.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
let scale = 1;
const si = args.indexOf('--scale');
if (si !== -1) {
  scale = Number(args[si + 1]);
  args.splice(si, 2);
}
if (!(scale > 0)) {
  console.error('--scale needs a positive number');
  process.exit(2);
}
const [outDir, phone, ...paths] = args;
if (!outDir || !phone || paths.length === 0) {
  console.error('usage: ui-screens.mjs [--scale N] <outDir> <phone|-> <path|name=path>...');
  process.exit(2);
}
const base = process.env.BASE_URL ?? 'http://localhost:3000';
mkdirSync(outDir, { recursive: true });
const pre = '/opt/pw-browsers/chromium';
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? (existsSync(pre) ? pre : undefined) });
const context = await browser.newContext({ viewport: { width: 375, height: 780 }, deviceScaleFactor: scale });
const page = await context.newPage();

if (phone !== '-') {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Phone number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

for (const entry of paths) {
  const named = entry.match(/^([\w-]+)=(\/.*)$/);
  const p = named ? named[2] : entry;
  await page.goto(`${base}${p}`, { waitUntil: 'networkidle' });
  const slug = named ? named[1] : (p.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/-+$/, '') || 'home') + (phone === '-' ? '-out' : '');
  // Hide the dev-only Next badge, then grow the viewport to the page height so fixed bars
  // (bottom nav, sticky book bar) sit at the bottom instead of mid-page in a full-page capture.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  const height = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, window.innerHeight));
  await page.setViewportSize({ width: 375, height });
  await page.screenshot({ path: join(outDir, `${slug}.png`) });
  await page.setViewportSize({ width: 375, height: 780 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  if (overflow) console.log(`OVERFLOW ${p}`);
  console.log(`saved ${slug}.png`);
}
await browser.close();
