import Link from 'next/link';
import { requireCompanyAdmin } from '@/features/companies/guards';
import { companyMonthSummary, subsidyUsageByStaff } from '@/features/companies/reports';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { Card, Chip, EmptyState, PageHeader } from '@/components/ui';
import { MonthNav, pickMonth } from '../month-nav';

export const dynamic = 'force-dynamic';

export default async function CompanyUsagePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { companyId } = await requireCompanyAdmin();
  const now = new Date();
  const month = pickMonth((await searchParams).month, now);
  const db = createAdminSupabase();
  const [usage, summary] = await Promise.all([
    subsidyUsageByStaff(db, companyId, month, now),
    companyMonthSummary(db, companyId, month, now),
  ]);
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Subsidy usage">What your company covers for each person</PageHeader>
      <MonthNav base="/company/usage" month={month} now={now} />
      <Card>
        <p className="text-sm font-semibold text-muted">Company pays this month</p>
        <p className="mt-1 text-3xl font-bold tracking-tight">{formatNaira(summary.subsidyKobo)}</p>
        <p className="mt-1 text-sm text-muted">{summary.rides} {summary.rides === 1 ? 'ride' : 'rides'}</p>
      </Card>
      {usage.length === 0 ? (
        <EmptyState title="No staff yet">Invite colleagues to see their usage here.</EmptyState>
      ) : (
        <ul className="space-y-2">
          {usage.map((u, i) => {
            const pct = u.capKobo ? Math.min(100, Math.round((u.subsidyKobo / u.capKobo) * 100)) : null;
            return (
              <Card as="li" key={i}>
                <div className="flex items-start justify-between gap-3">
                  <h2 className="min-w-0 break-words font-semibold">{u.staffName || 'Staff member'}</h2>
                  <Chip tone="accent">{formatNaira(u.subsidyKobo)}</Chip>
                </div>
                <p className="mt-1 text-sm text-muted">
                  {u.rides} {u.rides === 1 ? 'ride' : 'rides'}
                  {u.capKobo !== null ? ` · monthly cap ${formatNaira(u.capKobo)}` : ' · no monthly cap'}
                </p>
                {pct !== null && (
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" role="img" aria-label={`${pct}% of the monthly cap used`}>
                    <div className="h-full bg-brand" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </Card>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-semibold text-brand">
        <Link href={`/company/rides?month=${month}`}>See every ride</Link>
        <a href={`/company/export?month=${month}`}>Download CSV</a>
      </div>
    </main>
  );
}
