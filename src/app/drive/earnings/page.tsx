import Link from 'next/link';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate } from '@/lib/time/lagos';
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
      <main className="mx-auto w-full max-w-md p-6">
        <h1 className="text-2xl font-semibold">Earnings</h1>
        <p role="alert" className="mt-4 text-red-700">Couldn&apos;t load money data. Try again.</p>
      </main>
    );
  }
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href="/drive" className="text-sm underline">Your trips</Link>
      <h1 className="mt-2 text-2xl font-semibold">Earnings</h1>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded border p-3"><dt className="text-xs text-gray-600">Pending</dt><dd className="font-semibold">{formatNaira(e.pendingKobo)}</dd></div>
        <div className="rounded border p-3"><dt className="text-xs text-gray-600">Available</dt><dd className="font-semibold">{formatNaira(e.availableKobo)}</dd></div>
        <div className="rounded border p-3"><dt className="text-xs text-gray-600">Paid out</dt><dd className="font-semibold">{formatNaira(e.paidOutKobo)}</dd></div>
      </dl>
      <p className="mt-2 text-sm text-gray-600">Earnings become available 2 hours after the trip ends. We pay available earnings to your verified bank account once they reach ₦1,000.</p>
      {e.recent.length === 0 ? <p className="mt-6 text-gray-600">No earnings yet.</p> : (
        <ul className="mt-6 divide-y rounded border">
          {e.recent.map((r, i) => (
            <li key={i} className="flex items-center justify-between gap-2 p-3">
              <span>
                <span className="block font-medium">{r.route}</span>
                <span className="block text-sm text-gray-600">{lagosDate(r.date)} · {r.passenger}</span>
              </span>
              <span className="text-right">
                <span className="block font-medium">{formatNaira(r.amountKobo)}</span>
                <span className="block text-xs text-gray-600">{STATE_LABEL[r.state]}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
