import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Place search costs a Google request; both actions share one in-memory limit of 30 a minute per IP.
const ip = vi.hoisted(() => ({ value: '203.0.113.7' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': `${ip.value}, 10.0.0.1` }),
}));
vi.mock('@/lib/auth/guards', () => ({ requireUser: async () => ({ userId: 'u1' }), requireActive: async () => ({ userId: 'u1' }) }));
vi.mock('@/features/maps/get-provider', async () => {
  const { FakeMapsProvider } = await import('@/features/maps/fake-provider');
  return { getMapsProvider: () => new FakeMapsProvider() };
});

import { createRateLimiter } from '@/lib/rate-limit';
import { PLACE_SEARCH_LIMIT_MESSAGE, placeSearchLimiter } from '@/features/maps/search-limit';
import { searchPlacesPublicAction } from '@/features/search/actions';
import { searchPlacesAction } from '@/features/trips/actions';

describe('createRateLimiter', () => {
  it('allows 30 in a minute per key, refuses the 31st, and frees up as the minute passes', () => {
    let t = 1_000_000;
    const l = createRateLimiter({ limit: 30, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 30; i++) { expect(l.take('a')).toBe(true); t += 1000; }
    expect(l.take('a')).toBe(false); // 31st within a minute of the first
    expect(l.take('b')).toBe(true); // other IPs are unaffected
    t = 1_000_000 + 60_000; // the first search is now a minute old
    expect(l.take('a')).toBe(true);
    expect(l.take('a')).toBe(false);
  });

  it('keeps a bounded number of keys', () => {
    const l = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 3 });
    for (const k of ['a', 'b', 'c', 'd']) expect(l.take(k)).toBe(true);
    expect(l.size()).toBeLessThanOrEqual(3);
  });
});

describe('place search actions', () => {
  beforeEach(() => placeSearchLimiter.reset());
  afterEach(() => { ip.value = '203.0.113.7'; });

  it('refuses the 31st public search in a minute from one IP, with a message', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await searchPlacesPublicAction('yaba')).places).toEqual([{ id: 'yaba', name: 'Yaba (Sabo)' }]);
    }
    expect(await searchPlacesPublicAction('yaba')).toEqual({ places: [], message: PLACE_SEARCH_LIMIT_MESSAGE });
    expect(PLACE_SEARCH_LIMIT_MESSAGE).toBe('Too many searches. Wait a minute and try again.');
    ip.value = '198.51.100.2';
    expect((await searchPlacesPublicAction('yaba')).places).toHaveLength(1);
  });

  it('the signed-in search shares the same limit', async () => {
    for (let i = 0; i < 20; i++) await searchPlacesPublicAction('yaba');
    for (let i = 0; i < 10; i++) expect((await searchPlacesAction('yaba')).places).toHaveLength(1);
    expect(await searchPlacesAction('yaba')).toEqual({ places: [], message: PLACE_SEARCH_LIMIT_MESSAGE });
  });

  it('a short query costs nothing and is not counted', async () => {
    for (let i = 0; i < 40; i++) expect(await searchPlacesPublicAction('a')).toEqual({ places: [] });
    expect((await searchPlacesPublicAction('yaba')).places).toHaveLength(1);
  });
});
