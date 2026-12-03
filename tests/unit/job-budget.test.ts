import { afterEach, describe, expect, it, vi } from 'vitest';
import { JOBS_BUDGET_MS, runJobs, type Job, type JobDeps } from '@/features/jobs/run';

afterEach(() => vi.restoreAllMocks());

describe('runJobs time budget', () => {
  it('stops starting new jobs once 240 s have passed, and logs which were skipped', async () => {
    expect(JOBS_BUDGET_MS).toBe(240_000);
    let t = 0;
    const ran: string[] = [];
    const job = (name: string, takesMs: number): Job => ({
      name,
      async run() { ran.push(name); t += takesMs; return 1; },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await runJobs({} as JobDeps, new Date('2026-12-02T09:00:00Z'),
      [job('refunds', 200_000), job('payouts', 40_000), job('invoices', 1), job('lowBalance', 1)], { clock: () => t });
    // refunds and payouts start inside the budget; at 240 s nothing new starts.
    expect(ran).toEqual(['refunds', 'payouts']);
    expect(result).toEqual({ refunds: 1, payouts: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('skipped: invoices, lowBalance'));
  });

  it('runs every job when there is time', async () => {
    const jobs: Job[] = ['a', 'b'].map((name) => ({ name, run: async () => 2 }));
    expect(await runJobs({} as JobDeps, new Date(), jobs)).toEqual({ a: 2, b: 2 });
  });
});
