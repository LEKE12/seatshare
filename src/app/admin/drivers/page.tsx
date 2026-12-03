import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate } from '@/lib/time/lagos';
import { Card, EmptyState, PageHeader } from '@/components/ui';
import { listPendingApplications } from '@/features/admin/review';

export const dynamic = 'force-dynamic';

export default async function AdminDriversPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  await requireAdmin();
  const { done } = await searchParams;
  const rows = await listPendingApplications(createAdminSupabase());

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Driver applications" />
      {done === 'approved' && <p role="status" className="text-sm font-medium text-brand">Application approved.</p>}
      {done === 'rejected' && <p role="status" className="text-sm font-medium text-brand">Application rejected.</p>}
      {rows.length === 0 ? (
        <EmptyState title="No applications waiting." />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/drivers/${r.id}`} className="block">
                <Card className="space-y-1">
                  <p className="break-words font-semibold">{r.fullName}</p>
                  <p className="break-words text-sm">{[r.plate, [r.make, r.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</p>
                  <p className="text-sm text-muted">
                    {r.submittedAt ? lagosDate(new Date(r.submittedAt)) : ''} · {r.daysWaiting} {r.daysWaiting === 1 ? 'day' : 'days'} waiting
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
