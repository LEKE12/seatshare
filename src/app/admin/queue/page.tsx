import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { Button, Card, Chip, EmptyState, PageHeader, fieldClass } from '@/components/ui';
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
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Moderation queue" />
      {sp.done && <p role="status" className="text-sm font-medium text-brand">Done.</p>}
      {sp.e && <p role="alert" className="text-sm font-medium text-danger">That could not be completed. Reload and try again.</p>}
      {items.length === 0 ? <EmptyState title="Nothing waiting." /> : (
        <ul className="space-y-3">
          {items.map((i) => (
            <Card as="li" key={`${i.kind}-${i.id}`} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone={i.kind === 'alert' ? 'danger' : i.kind === 'dispute' ? 'accent' : 'muted'}>{LABEL[i.kind]}</Chip>
                <span className="font-semibold">{i.userName}</span>
              </div>
              <p className="break-words text-sm">{i.summary}</p>
              <p className="text-xs text-muted">{lagosDate(i.createdAt)} {lagosTime(i.createdAt)}</p>
              {i.kind === 'alert' && <Link href="/admin/alerts" className="text-sm font-semibold text-brand underline">Open alerts</Link>}
              {i.kind === 'chat_flags' && (
                <div className="flex gap-3 text-sm font-semibold text-brand">
                  <Link href="/admin/chat-flags" className="underline">Open chat flags</Link>
                  <Link href={`/admin/users/${i.id}`} className="underline">User</Link>
                </div>
              )}
              {i.kind === 'dispute' && (
                <form action={resolveDisputeAction} className="flex flex-wrap gap-2">
                  <input type="hidden" name="booking" value={i.id} />
                  <Button type="submit" name="outcome" value="release" variant="outline" className="!px-3 !py-2">Release to driver</Button>
                  <Button type="submit" name="outcome" value="refund_seat" variant="outline" className="!px-3 !py-2">Refund seat</Button>
                  <Button type="submit" name="outcome" value="refund_all" variant="outline" className="!px-3 !py-2">Refund seat and fee</Button>
                </form>
              )}
              {i.kind === 'report' && (
                <form action={resolveReportAction} className="flex gap-2">
                  <input type="hidden" name="id" value={i.id} />
                  <label className="sr-only" htmlFor={`note-${i.id}`}>Note</label>
                  <input id={`note-${i.id}`} name="note" required minLength={3} maxLength={500} placeholder="What was done" className={`${fieldClass} min-w-0 flex-1`} />
                  <Button type="submit" variant="outline">Resolve</Button>
                </form>
              )}
              {i.kind === 'low_rating' && (
                <form action={reviewRatingAction}>
                  <input type="hidden" name="id" value={i.id} />
                  <Button type="submit" variant="outline" className="!px-3 !py-2">Mark reviewed</Button>
                </form>
              )}
            </Card>
          ))}
        </ul>
      )}
    </main>
  );
}
