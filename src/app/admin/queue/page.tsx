import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { listQueue, type QueueItem } from '@/features/admin/queue';
import { resolveDisputeAction, resolveReportAction, reviewRatingAction } from '@/features/admin/moderation-actions';

export const dynamic = 'force-dynamic';

const LABEL: Record<QueueItem['kind'], string> = {
  alert: 'Emergency alert', dispute: 'Ride dispute', report: 'Report', low_rating: 'Low rating', chat_flags: 'Chat flags',
};

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ done?: string; e?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const items = await listQueue(createAdminSupabase(), new Date());
  return (
    <main className="mx-auto w-full max-w-3xl p-4">
      <h1 className="text-2xl font-semibold">Moderation queue</h1>
      {sp.done && <p role="status" className="mt-2 text-sm">Done.</p>}
      {sp.e && <p role="alert" className="mt-2 text-sm text-red-700">That could not be completed. Reload and try again.</p>}
      {items.length === 0 ? <p className="mt-4">Nothing waiting.</p> : (
        <ul className="mt-4 divide-y rounded border">
          {items.map((i) => (
            <li key={`${i.kind}-${i.id}`} className="space-y-2 p-3">
              <p className="font-medium">{LABEL[i.kind]} · {i.userName}</p>
              <p className="text-sm text-gray-700">{i.summary}</p>
              <p className="text-xs text-gray-600">{lagosDate(i.createdAt)} {lagosTime(i.createdAt)}</p>
              {i.kind === 'alert' && <Link href="/admin/alerts" className="text-sm underline">Open alerts</Link>}
              {i.kind === 'chat_flags' && (
                <div className="flex gap-3 text-sm">
                  <Link href="/admin/chat-flags" className="underline">Open chat flags</Link>
                  <Link href={`/admin/users/${i.id}`} className="underline">User</Link>
                </div>
              )}
              {i.kind === 'dispute' && (
                <form action={resolveDisputeAction} className="flex flex-wrap gap-2">
                  <input type="hidden" name="booking" value={i.id} />
                  <button name="outcome" value="release" className="rounded border px-3 py-1">Release to driver</button>
                  <button name="outcome" value="refund_seat" className="rounded border px-3 py-1">Refund seat</button>
                  <button name="outcome" value="refund_all" className="rounded border px-3 py-1">Refund seat and fee</button>
                </form>
              )}
              {i.kind === 'report' && (
                <form action={resolveReportAction} className="flex gap-2">
                  <input type="hidden" name="id" value={i.id} />
                  <label className="sr-only" htmlFor={`note-${i.id}`}>Note</label>
                  <input id={`note-${i.id}`} name="note" required minLength={3} maxLength={500} placeholder="What was done" className="flex-1 rounded border p-2" />
                  <button type="submit" className="rounded border px-3 py-2">Resolve</button>
                </form>
              )}
              {i.kind === 'low_rating' && (
                <form action={reviewRatingAction}>
                  <input type="hidden" name="id" value={i.id} />
                  <button type="submit" className="rounded border px-3 py-1">Mark reviewed</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
