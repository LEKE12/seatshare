import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const raw = execFileSync('pnpm', ['--silent', 'supabase', 'status', '-o', 'env'], {
  encoding: 'utf8',
  env: { ...process.env, SUPABASE_INTERNAL_IMAGE_REGISTRY: process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY ?? 'docker.io' },
});

const status: Record<string, string> = {};
for (const line of raw.split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)="?(.*?)"?$/);
  if (m) status[m[1]] = m[2];
}

const url = status.API_URL;
const anon = status.ANON_KEY;
const service = status.SERVICE_ROLE_KEY;
if (!url || !anon || !service) throw new Error('Could not read API_URL/ANON_KEY/SERVICE_ROLE_KEY from `supabase status`. Is the stack running?');

// Keep an existing secret so stored hashes stay valid across re-runs.
function existingSecret(name: string): string | undefined {
  if (!existsSync('.env.local')) return undefined;
  return readFileSync('.env.local', 'utf8').match(new RegExp(`^${name}=(.+)$`, 'm'))?.[1];
}
const ninSecret = existingSecret('NIN_HASH_SECRET') ?? randomBytes(32).toString('hex');
const paymentSecret = existingSecret('PAYMENT_SECRET_KEY') ?? randomBytes(32).toString('hex');

const app = [
  `NEXT_PUBLIC_SUPABASE_URL=${url}`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY=${anon}`,
  `SUPABASE_SERVICE_ROLE_KEY=${service}`,
  `NIN_HASH_SECRET=${ninSecret}`,
  'IDENTITY_PROVIDER=fake',
  'BANK_RESOLVER=fake',
  'PAYMENT_PROVIDER=fake',
  `PAYMENT_SECRET_KEY=${paymentSecret}`,
  '',
].join('\n');

const test = app + [`SUPABASE_URL=${url}`, `SUPABASE_ANON_KEY=${anon}`, `SUPABASE_SERVICE_ROLE_KEY=${service}`, ''].join('\n');

writeFileSync('.env.local', app);
writeFileSync('.env.test', test);
console.log('Wrote .env.local and .env.test');
