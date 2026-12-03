import { timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';
import { buildJobDeps } from '@/features/jobs/deps';
import { runJobs } from '@/features/jobs/run';

export const maxDuration = 60;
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
