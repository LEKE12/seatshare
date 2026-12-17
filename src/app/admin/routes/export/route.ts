import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { NotAdminError, assertAdmin } from '@/features/admin/review';
import { buildRoutesReport, parseFilters, routesCsv, routesFilename } from '@/features/metrics/routes-report';

export const dynamic = 'force-dynamic';

/** GET /admin/routes/export?period=&since=&band=: the Routes page rows as CSV. Admins only; anyone else gets 403. */
export async function GET(request: Request) {
  const { data } = await (await createServerSupabase()).auth.getUser();
  const db = createAdminSupabase();
  if (!data.user) return new Response('Forbidden', { status: 403 });
  try {
    await assertAdmin(db, data.user.id);
  } catch (e) {
    if (e instanceof NotAdminError) return new Response('Forbidden', { status: 403 });
    throw e;
  }
  const q = new URL(request.url).searchParams;
  const now = new Date();
  const f = parseFilters({ period: q.get('period') ?? undefined, since: q.get('since') ?? undefined, band: q.get('band') ?? undefined }, now);
  const rows = await buildRoutesReport(db, f);
  return new Response(routesCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${routesFilename(f, now)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
