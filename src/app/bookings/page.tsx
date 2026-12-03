import Link from 'next/link';
import { Button, Card, Chip, EmptyState, PageHeader } from '@/components/ui';
import { openChatAction } from '@/features/chat/actions';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
import { messageForCode } from '@/features/cancel/messages';
import { listConfirmedBookings, listPendingRefunds, listWaitingRequests, type MyBooking } from '@/features/booking/my-bookings';

function statusTone(status: string): 'brand' | 'accent' | 'muted' {
  if (status === 'confirmed') return 'brand';
  if (status === 'requested') return 'accent';
  return 'muted';
}

function statusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

function List({ items, cancellable = false, waiting = false }: { items: MyBooking[]; cancellable?: boolean; waiting?: boolean }) {
  if (items.length === 0) return <p className="mt-2 text-sm text-muted">None.</p>;
  return (
    <ul className="mt-2 space-y-3">
      {items.map((b) => (
        <Card as="li" key={b.id}>
          <div className="flex items-start justify-between gap-3">
            <p className="font-bold">{lagosDateLabel(b.pickupAt)} {lagosTime(b.pickupAt)}</p>
            <Chip tone={statusTone(b.status)}>{statusLabel(b.status)}</Chip>
          </div>
          <p className="mt-1 break-words text-sm">{b.pickupName} → {b.dropoffName}</p>
          <p className="mt-0.5 break-words text-sm text-muted">{b.driverName}{b.car ? ` · ${b.car}` : ''} · {formatNaira(b.priceKobo)}</p>
          {waiting && b.expiresAt && (
            <p className="mt-1 text-sm text-accent-ink">Waiting for the driver to accept — expires {lagosTime(b.expiresAt)}</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm font-semibold">
            <Link href={`/rides/${b.id}`} className="text-brand">Trip day view</Link>
            <form action={openChatAction}>
              <input type="hidden" name="trip" value={b.tripId} />
              <button type="submit" className="font-semibold text-brand">Message driver</button>
            </form>
            {cancellable && (
              <>
                <Link href={`/bookings/${b.id}/cancel`} className="text-danger">Cancel</Link>
                {items.filter((o) => o.paymentId === b.paymentId).length > 1 && (
                  <Link href={`/bookings/${b.id}/cancel?all=1`} className="text-danger">Cancel all remaining</Link>
                )}
              </>
            )}
          </div>
        </Card>
      ))}
    </ul>
  );
}

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ cancelled?: string; e?: string }> }) {
  const sp = await searchParams;
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  const { upcoming, past } = await listConfirmedBookings(db, userId);
  const refunds = await listPendingRefunds(db, userId);
  const waiting = await listWaitingRequests(db, userId);
  const isEmpty = waiting.length + upcoming.length + past.length + refunds.bookings.length + refunds.payments.length === 0;
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="My bookings" />
      {sp.cancelled === '1' && <p role="status" className="mt-2 text-brand">Booking cancelled. Any refund is on its way.</p>}
      {messageForCode(sp.e) && <p role="alert" className="mt-2 text-danger">{messageForCode(sp.e)}</p>}
      {waiting.length > 0 && (
        <section aria-labelledby="waiting-heading">
          <h2 id="waiting-heading" className="mt-5 text-lg font-bold">Waiting for the driver</h2>
          <List items={waiting} cancellable waiting />
        </section>
      )}
      {isEmpty && (
        <div className="mt-4">
          <EmptyState title="No bookings yet" action={<Button href="/search">Find a ride</Button>}>Book a ride and it will show up here.</EmptyState>
        </div>
      )}
      {!isEmpty && (
        <>
          <h2 className="mt-5 text-lg font-bold">Upcoming</h2>
          {upcoming.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing coming up.</p> : <List items={upcoming} cancellable />}
          <h2 className="mt-6 text-lg font-bold">Past</h2>
          {past.length === 0 ? <p className="mt-2 text-sm text-muted">No past trips yet.</p> : <List items={past} />}
        </>
      )}
      {(refunds.bookings.length > 0 || refunds.payments.length > 0) && (
        <section aria-labelledby="refunds-heading">
          <h2 id="refunds-heading" className="mt-6 text-lg font-bold">Refunds pending</h2>
          <ul className="mt-2 space-y-3">
            {refunds.bookings.map((b) => (
              <Card as="li" key={b.id}>
                <p className="font-bold">{lagosDateLabel(b.pickupAt)} {lagosTime(b.pickupAt)}</p>
                <p>{b.pickupName} → {b.dropoffName}</p>
                <p className="text-sm text-muted">{formatNaira(b.priceKobo)} will be refunded</p>
              </Card>
            ))}
            {refunds.payments.map((p) => (
              <Card as="li" key={p.paymentId}>
                <p className="font-bold">{p.paidAt ? `${lagosDateLabel(p.paidAt)} ${lagosTime(p.paidAt)}` : 'Payment'}</p>
                <p className="text-sm text-muted">Payment that did not match a booking: {formatNaira(p.amountKobo)} will be refunded</p>
              </Card>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
