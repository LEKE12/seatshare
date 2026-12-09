import { describe, expect, it } from 'vitest';
import { parseTunnelUrl, phoneEnv, refuseReason } from '../../scripts/phone-core';

describe('parseTunnelUrl', () => {
  it('finds the tunnel URL in a cloudflared log line', () => {
    expect(parseTunnelUrl('2026-12-09T10:00:00Z INF |  https://quiet-river-1234.trycloudflare.com  |')).toBe(
      'https://quiet-river-1234.trycloudflare.com',
    );
  });
  it('ignores the api host', () => {
    expect(parseTunnelUrl('https://api.trycloudflare.com/tunnel')).toBeNull();
  });
  it('returns null when there is no URL', () => {
    expect(parseTunnelUrl('no url')).toBeNull();
  });
});

const env = (e: Record<string, string>) => e as NodeJS.ProcessEnv;

describe('phoneEnv', () => {
  it('sets both URLs, keeps the rest and does not mutate the input', () => {
    const base = env({ A: '1', APP_URL: 'x' });
    const out = phoneEnv(base, 'https://a.trycloudflare.com', 'https://b.trycloudflare.com');
    expect(out.APP_URL).toBe('https://a.trycloudflare.com');
    expect(out.NEXT_PUBLIC_SUPABASE_URL).toBe('https://b.trycloudflare.com');
    expect(out.A).toBe('1');
    expect(base).toEqual({ A: '1', APP_URL: 'x' });
  });
});

describe('refuseReason', () => {
  it('refuses production', () => {
    expect(refuseReason(env({ APP_ENV: 'production' }))).toBeTruthy();
  });
  it('allows anything else', () => {
    expect(refuseReason(env({}))).toBeNull();
  });
});
