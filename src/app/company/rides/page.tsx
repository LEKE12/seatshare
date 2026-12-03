import { requireCompanyAdmin } from '@/features/companies/guards';
import { listCompanyRides } from '@/features/companies/reports';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel } from '@/lib/time/lagos';
import { Card, Chip, EmptyState, PageHeader } from '@/components/ui';
import { MonthNav, pickMonth } from '../month-nav';

export const dynamic = 'force-dynamic';

const label = (status: string) => status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export default async function CompanyRidesPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { companyId } = await requireCompanyAdmin();
  const now = new Date();
  const month = pickMonth((await searchParams).month, now);
  const rides = await listCompanyRides(createAdminSupabase(), companyId, month, now);
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Rides by staff">Every company ride in the month</PageHeader>
      <MonthNav base="/company/rides" month={month} now={now} />
      <a href={`/company/export?month=${month}`} className="inline-block text-sm font-semibold text-brand">Download CSV</a>
      {rides.length === 0 ? (
        <EmptyState title="No rides this month">Rides your staff take on company trips show up here.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {rides.map((r) => (
            <Card as="li" key={r.bookingId}>
              <div className="flex items-start justify-between gap-3">
                <p className="font-bold">{lagosDateLabel(r.date)}</p>
                <Chip tone={r.status === 'completed' ? 'brand' : 'muted'}>{label(r.status)}</Chip>
              </div>
              <p className="mt-1 break-words text-sm font-semibold">{r.staffName}</p>
              <p className="break-words text-sm text-muted">{r.route}</p>
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-sm">
                <div><dt className="text-muted">Fare</dt><dd>{formatNaira(r.seatKobo)}</dd></div>
                <div><dt className="text-muted">Company pays</dt><dd><Chip tone="accent">{formatNaira(r.subsidyKobo)}</Chip></dd></div>
                <div><dt className="text-muted">Staff paid</dt><dd>{formatNaira(r.staffPaidKobo)}</dd></div>
              </dl>
            </Card>
          ))}
        </ul>
      )}
    </main>
  );
}
