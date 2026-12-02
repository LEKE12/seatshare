import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { listPendingApplications } from '@/features/admin/review';

export const dynamic = 'force-dynamic';

export default async function AdminDriversPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  await requireAdmin();
  const { done } = await searchParams;
  const rows = await listPendingApplications(createAdminSupabase());

  return (
    <main className="mx-auto w-full max-w-3xl p-4">
      <h1 className="text-2xl font-semibold">Driver applications</h1>
      {done === 'approved' && <p role="status" className="mt-2 text-green-700">Application approved.</p>}
      {done === 'rejected' && <p role="status" className="mt-2 text-green-700">Application rejected.</p>}
      {rows.length === 0 ? (
        <p className="mt-4">No applications waiting.</p>
      ) : (
        <ul className="mt-4 divide-y rounded border">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/drivers/${r.id}`} className="grid grid-cols-2 gap-x-3 gap-y-1 p-3 hover:bg-gray-50 sm:grid-cols-4">
                <span className="font-medium">{r.fullName}</span>
                <span>{r.plate}</span>
                <span>{[r.make, r.model].filter(Boolean).join(' ')}</span>
                <span className="text-sm text-gray-600">
                  {r.submittedAt ? new Date(r.submittedAt).toLocaleDateString('en-GB') : ''} · {r.daysWaiting} {r.daysWaiting === 1 ? 'day' : 'days'} waiting
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
