import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Button, Card, EmptyState, PageHeader, buttonClass, fieldClass, labelClass } from '@/components/ui';
import { buildRoutesReport, parseFilters } from '@/features/metrics/routes-report';

export const dynamic = 'force-dynamic';

type SP = { period?: string; since?: string; band?: string };

export default async function AdminRoutesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  const sp = await searchParams;
  const f = parseFilters(sp, new Date());
  let rows;
  try {
    rows = await buildRoutesReport(createAdminSupabase(), f);
  } catch (err) {
    console.error('routes page load failed:', err);
    return (
      <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
        <PageHeader title="Routes" />
        <p role="alert" className="text-sm font-medium text-danger">Couldn&apos;t load route data. Try again.</p>
      </main>
    );
  }
  const sum = (k: 'trips' | 'seatsOffered' | 'seatsBooked' | 'searches' | 'noCar') => rows.reduce((a, r) => a + r[k], 0);
  const qs = new URLSearchParams({ period: f.period.kind, band: f.band });
  if (f.period.kind === 'since') qs.set('since', f.period.date);
  const th = 'p-3 font-medium';
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Routes" />
      <Card>
        <form method="get" action="/admin/routes" className="flex flex-wrap items-end gap-3">
          <label className={labelClass}>Period
            <select name="period" defaultValue={f.period.kind} className={`mt-1 ${fieldClass}`}>
              <option value="last7">Last 7 days</option>
              <option value="last30">Last 30 days</option>
              <option value="since">Since</option>
            </select>
          </label>
          <label className={labelClass}>Since date
            <input name="since" type="date" defaultValue={f.period.kind === 'since' ? f.period.date : ''} className={`mt-1 ${fieldClass}`} />
          </label>
          <label className={labelClass}>Time of day
            <select name="band" defaultValue={f.band} className={`mt-1 ${fieldClass}`}>
              <option value="all">All day</option>
              <option value="morning">Morning rush (5–10am)</option>
              <option value="evening">Evening rush (3–8pm)</option>
            </select>
          </label>
          <Button type="submit" variant="outline">Apply</Button>
        </form>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          Totals: {sum('trips')} trips · {sum('seatsOffered')} seats · {sum('seatsBooked')} booked · {sum('searches')} searches · {sum('noCar')} with no car
        </p>
        <a href={`/admin/routes/export?${qs.toString()}`} className={buttonClass('outline')}>Download CSV</a>
      </div>
      {rows.length === 0 ? <EmptyState title="No data for this period" /> : (
        <Card className="overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className={th}>Route</th>
                <th className={`${th} text-right`}>Trips</th>
                <th className={`${th} text-right`}>Seats</th>
                <th className={`${th} text-right`}>Booked</th>
                <th className={`${th} text-right`}>Full</th>
                <th className={`${th} text-right`}>Searches</th>
                <th className={`${th} text-right`}>No car</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.route} className="border-t border-line">
                  <td className="p-3">{r.route}</td>
                  <td className="p-3 text-right">{r.trips}</td>
                  <td className="p-3 text-right">{r.seatsOffered}</td>
                  <td className="p-3 text-right">{r.seatsBooked}</td>
                  <td className="p-3 text-right">{r.fullPct === null ? '—' : `${r.fullPct}%`}</td>
                  <td className="p-3 text-right">{r.searches}</td>
                  <td className="p-3 text-right font-semibold">{r.noCar}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </main>
  );
}
