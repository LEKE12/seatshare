import { timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';
import { buildJobDeps } from '@/features/jobs/deps';
import { runJobs } from '@/features/jobs/run';

// runJobs stops starting new jobs after 240 s (JOBS_BUDGET_MS), leaving room for the one in flight.
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

function authorized(req: Request): boolean {
  const secret = env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function GET(req: Request): Promise<Response> {
  if (!authorized(req)) return Response.json({ ok: false }, { status: 401 });
  const result = await runJobs(buildJobDeps(), new Date());
  return Response.json({ ok: true, result });
}
