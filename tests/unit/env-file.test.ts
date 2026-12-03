import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { applyEnvFile, parseEnvFile } from '../../scripts/env-file';

const root = resolve(__dirname, '../..');
const template = readFileSync(join(root, '.env.example'), 'utf8');

/** The real template with some values filled in, keeping each line's trailing ` # comment`. */
function filled(values: Record<string, string>): string {
  return template
    .split('\n')
    .map((line) => {
      const m = /^([A-Z0-9_]+)=(\s*)(#.*)?$/.exec(line);
      if (!m || values[m[1]] === undefined) return line;
      return `${m[1]}=${values[m[1]]}${m[2] || ' '}${m[3] ?? ''}`.trimEnd();
    })
    .join('\n');
}

describe('parseEnvFile', () => {
  it('reads every name in the untouched .env.example as empty (the comments are not values)', () => {
    const parsed = parseEnvFile(template);
    expect(Object.keys(parsed)).toEqual(expect.arrayContaining(['APP_ENV', 'APP_URL', 'CRON_SECRET', 'PAYSTACK_SECRET_KEY', 'MAIL_FROM']));
    for (const [k, v] of Object.entries(parsed)) expect([k, v]).toEqual([k, '']);
    expect(parsed).not.toHaveProperty('SUPABASE_URL'); // commented-out lines are skipped
  });

  it('a value followed by whitespace and # comment is just the value; quoted values keep #', () => {
    const parsed = parseEnvFile(filled({
      APP_ENV: 'production',
      APP_URL: 'https://seatshare.example',
      MAIL_FROM: '"SeatShare #1 <hello@seatshare.example>"',
      TERMII_SENDER_ID: "'Seat#Share'",
      CRON_SECRET: 'abc#def',
    }));
    expect(parsed.APP_ENV).toBe('production');
    expect(parsed.APP_URL).toBe('https://seatshare.example');
    expect(parsed.MAIL_FROM).toBe('SeatShare #1 <hello@seatshare.example>');
    expect(parsed.TERMII_SENDER_ID).toBe('Seat#Share');
    expect(parsed.CRON_SECRET).toBe('abc#def'); // a # with no whitespace before it is part of the value
    expect(parsed.PAYSTACK_SECRET_KEY).toBe('');
  });

  it('handles CRLF line endings, export prefixes and blank values', () => {
    expect(parseEnvFile('export A=1 # one\r\nB=\r\nC=  # c\r\n# D=4\r\n')).toEqual({ A: '1', B: '', C: '' });
  });

  it('applyEnvFile sets only non-empty values that are not already in the environment', () => {
    const target: Record<string, string | undefined> = { A: 'real' };
    applyEnvFile('A=file\nB=2 # two\nC=   # empty\n', target);
    expect(target).toEqual({ A: 'real', B: '2' });
  });
});

describe('pnpm check:env with a .env.local copied from .env.example', () => {
  it('accepts correctly filled values that keep the template comments', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'check-env-file-'));
    writeFileSync(join(cwd, '.env.local'), filled({
      APP_URL: 'https://seatshare.example',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
      SUPABASE_SERVICE_ROLE_KEY: 'service',
      NIN_HASH_SECRET: 'x'.repeat(16),
      PAYMENT_SECRET_KEY: 'y'.repeat(16),
      MAPS_PROVIDER: 'fake',
    }));
    const r = spawnSync(join(root, 'node_modules/.bin/tsx'), ['--conditions', 'react-server', join(root, 'scripts/check-env.ts')], {
      cwd, env: { PATH: process.env.PATH ?? '' } as unknown as NodeJS.ProcessEnv, encoding: 'utf8',
    });
    expect(r.stderr + r.stdout).toContain('OK');
    expect(r.status).toBe(0);
  });
});
