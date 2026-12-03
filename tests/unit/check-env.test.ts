import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const base = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  NIN_HASH_SECRET: 'x'.repeat(16),
  PAYMENT_SECRET_KEY: 'y'.repeat(16),
};

function run(extra: Record<string, string>) {
  // Run in an empty directory so a real .env.local cannot leak in.
  const cwd = mkdtempSync(join(tmpdir(), 'check-env-'));
  return spawnSync(join(root, 'node_modules/.bin/tsx'), ['--conditions', 'react-server', join(root, 'scripts/check-env.ts')], {
    cwd,
    env: { PATH: process.env.PATH ?? '', ...base, ...extra } as unknown as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
}

describe('pnpm check:env', () => {
  it('prints OK with dev defaults', () => {
    const r = run({});
    expect(r.stdout).toContain('OK');
    expect(r.status).toBe(0);
  });

  it('exits 1 and lists the problems for production with fake providers', () => {
    const r = run({ APP_ENV: 'production' });
    expect(r.status).toBe(1);
    expect(r.stderr + r.stdout).toContain('fake providers');
    expect(r.stderr + r.stdout).toContain('CRON_SECRET');
  });

  it('names a missing var when a real provider is selected', () => {
    const r = run({ MAILER: 'resend' });
    expect(r.status).toBe(1);
    expect(r.stderr + r.stdout).toContain('RESEND_API_KEY');
  });
});
