import { describe, expect, it } from 'vitest';
import { GET, maxDuration } from '@/app/api/jobs/run/route';
import { JOBS } from '@/features/jobs/run';

const secret = process.env.CRON_SECRET!;
const call = (auth?: string) =>
  GET(new Request('http://localhost/api/jobs/run', { headers: auth ? { authorization: auth } : {} }));

describe('GET /api/jobs/run', () => {
  it('rejects a missing header', async () => {
    expect((await call()).status).toBe(401);
  });
  it('rejects a wrong secret', async () => {
    expect((await call(`Bearer ${'z'.repeat(secret.length)}`)).status).toBe(401);
  });
  it('runs the jobs with the right secret', async () => {
    const res = await call(`Bearer ${secret}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(Object.keys(body.result)).toEqual(JOBS.map((j) => j.name));
    expect(maxDuration).toBe(300);
  });
});
