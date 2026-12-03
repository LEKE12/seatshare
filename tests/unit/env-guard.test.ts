import { describe, expect, it } from 'vitest';
import { parseEnv, isDevToolsEnabled } from '@/lib/env';

const base = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  NIN_HASH_SECRET: 'x'.repeat(16),
  PAYMENT_SECRET_KEY: 'y'.repeat(16),
};
const real = { ...base, CRON_SECRET: 'c'.repeat(32) };

describe('production guard', () => {
  it('defaults to development and needs no CRON_SECRET', () => {
    const e = parseEnv(base);
    expect(e.APP_ENV).toBe('development');
  });

  it('rejects fake providers in production, naming each', () => {
    expect(() => parseEnv({ ...real, APP_ENV: 'production', PAYMENT_PROVIDER: 'fake' })).toThrow(
      /Production cannot use fake providers: .*PAYMENT_PROVIDER/,
    );
    expect(() => parseEnv({ ...real, APP_ENV: 'production' })).toThrow(/IDENTITY_PROVIDER.*MAILER/);
  });

  it('requires CRON_SECRET in production, naming it', () => {
    expect(() => parseEnv({ ...base, APP_ENV: 'production' })).toThrow(/CRON_SECRET/);
    expect(() => parseEnv({ ...base, APP_ENV: 'production', CRON_SECRET: 'short' })).toThrow(/CRON_SECRET/);
  });

  it('reports both problems when fakes and no secret in production', () => {
    expect(() => parseEnv({ ...base, APP_ENV: 'production' })).toThrow(/fake providers.*CRON_SECRET/);
  });

  it('dev tools are off in production and on elsewhere', () => {
    expect(isDevToolsEnabled({ APP_ENV: 'production' })).toBe(false);
    expect(isDevToolsEnabled({ APP_ENV: 'development' })).toBe(true);
    expect(isDevToolsEnabled({ APP_ENV: 'test' })).toBe(true);
    expect(isDevToolsEnabled()).toBe(true);
  });
});
