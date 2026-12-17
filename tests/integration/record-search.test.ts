import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { recordSearch, resetSearchRepeatsForTests } from '@/features/metrics/record-search';
import { purgeSearchEventsJob } from '@/features/jobs/purge-search-events';
import { JOBS } from '@/features/jobs/run';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const GBAGADA = { lat: 6.5568, lng: 3.3903 };
const MARINA = { lat: 6.4484, lng: 3.3947 };
const T0 = new Date('2026-12-09T08:00:00Z');
const MIN = 60_000;
const base = {
  viewerKey: 'viewer-secret-key-123', from: GBAGADA, to: MARINA, date: '2026-12-10', time: '07:30',
  outcome: 'none' as const, companyOnly: false,
};
const clear = () => db.from('search_events').delete().gte('id', 0);
const rows = async () => (await db.from('search_events').select('*')).data ?? [];

beforeEach(async () => {
  resetSearchRepeatsForTests();
  await clear();
});

describe('recordSearch', () => {
  it('writes one row for a repeat within 10 minutes and another after', async () => {
    await recordSearch({ db, now: () => T0 }, base);
    await recordSearch({ db, now: () => new Date(T0.getTime() + 9 * MIN) }, base);
    expect(await rows()).toHaveLength(1);
    await recordSearch({ db, now: () => new Date(T0.getTime() + 11 * MIN) }, base);
    expect(await rows()).toHaveLength(2);
  });

  it('treats a different wanted hour as a new search', async () => {
    await recordSearch({ db, now: () => T0 }, base);
    await recordSearch({ db, now: () => T0 }, { ...base, time: '08:00' });
    expect(await rows()).toHaveLength(2);
  });

  it('stores areas, wanted hour and nothing identifying', async () => {
    await recordSearch({ db, now: () => T0 }, { ...base, outcome: 'full', companyOnly: true });
    await recordSearch({ db, now: () => T0 }, { ...base, viewerKey: 'other', time: undefined });
    const all = await rows();
    const withTime = all.find((r) => r.wanted_hour === 7)!;
    expect(withTime).toMatchObject({ from_area: 'Gbagada', to_area: 'Marina', outcome: 'full', company_only: true });
    expect(all.find((r) => r.wanted_hour === null)).toBeTruthy();
    for (const r of all) {
      expect(Object.values(r).some((v) => String(v).includes('viewer-secret') || String(v).includes('other'))).toBe(false);
    }
  });

  it('logs and swallows a database error', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stub = { from: () => ({ insert: async () => ({ error: { message: 'boom' } }) }) } as unknown as SupabaseClient;
    await expect(recordSearch({ db: stub, now: () => T0 }, base)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('purgeSearchEventsJob', () => {
  it('is registered last and deletes rows older than 6 months', async () => {
    expect(JOBS[JOBS.length - 1]).toBe(purgeSearchEventsJob);
    expect(purgeSearchEventsJob.name).toBe('purge-search-events');
    const now = new Date('2026-12-09T03:00:00Z');
    const old = new Date('2026-05-09T03:00:00Z').toISOString();
    const { error } = await db.from('search_events').insert([
      { searched_at: old, from_area: 'Ikeja', to_area: 'Yaba', outcome: 'none' },
      { searched_at: now.toISOString(), from_area: 'Ikeja', to_area: 'Yaba', outcome: 'none' },
    ]);
    if (error) throw error;
    const n = await purgeSearchEventsJob.run({ db } as never, now);
    expect(n).toBe(1);
    expect(await rows()).toHaveLength(1);
  });
});
