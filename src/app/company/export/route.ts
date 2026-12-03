import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { buildRidesExport } from '@/features/companies/reports';

export const dynamic = 'force-dynamic';

/** GET /company/export?month=YYYY-MM: the company's rides for a Lagos month as CSV. Company admins only; anyone else gets 403. */
export async function GET(request: Request) {
  const { data } = await (await createServerSupabase()).auth.getUser();
  const month = new URL(request.url).searchParams.get('month');
  const res = await buildRidesExport(createAdminSupabase(), data.user?.id ?? null, month);
  if (!res.ok) return new Response(res.status === 400 ? 'Bad month' : 'Forbidden', { status: res.status });
  return new Response(res.body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${res.filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
