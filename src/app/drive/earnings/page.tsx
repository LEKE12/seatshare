import { Card, EmptyState, PageHeader } from '@/components/ui';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel } from '@/lib/time/lagos';
import { getDriverEarnings } from '@/features/settlement/earnings';

export const dynamic = 'force-dynamic';

const STATE_LABEL = { pending: 'Pending', available: 'Available', paid: 'Paid out' } as const;

export default async function EarningsPage() {
  const { userId } = await requireVerified();
  let e: Awaited<ReturnType<typeof getDriverEarnings>>;
  try {
    e = await getDriverEarnings(createAdminSupabase(), userId);
  } catch (err) {
    console.error('earnings load failed:', err);
    return (
      <main className="mx-auto w-full max-w-md p-4">
        <PageHeader title="Earnings" />
        <p role="alert" className="text-sm font-semibold text-danger">Couldn&apos;t load money data. Try again.</p>
      </main>
    );
  }
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Earnings" back={{ href: '/drive', label: 'Your trips' }} />
      <Card className="!bg-brand !border-brand text-white">
        <dl>
          <dt className="text-sm opacity-80">Available</dt>
          <dd className="text-3xl font-bold tracking-tight">{formatNaira(e.availableKobo)}</dd>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/20 pt-3">
            <div><dt className="text-xs opacity-80">Pending</dt><dd className="text-lg font-bold">{formatNaira(e.pendingKobo)}</dd></div>
            <div><dt className="text-xs opacity-80">Paid out</dt><dd className="text-lg font-bold">{formatNaira(e.paidOutKobo)}</dd></div>
          </div>
        </dl>
      </Card>
      <p className="mt-3 text-sm text-muted">Earnings become available 2 hours after the trip ends. We pay available earnings to your verified bank account once they reach ₦1,000.</p>
      <h2 className="mb-2 mt-5 text-lg font-bold">History</h2>
      {e.recent.length === 0 ? <EmptyState title="No earnings yet" /> : (
        <ul className="space-y-2">
          {e.recent.map((r, i) => (
            <Card as="li" key={i} className="flex items-center justify-between gap-3 !p-3">
              <span className="min-w-0">
                <span className="block break-words font-semibold">{r.route}</span>
                <span className="block break-words text-sm text-muted">{lagosDateLabel(r.date)} · {r.passenger}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-bold">{formatNaira(r.amountKobo)}</span>
                <span className="block text-xs text-muted">{STATE_LABEL[r.state]}</span>
              </span>
            </Card>
          ))}
        </ul>
      )}
    </main>
  );
}
