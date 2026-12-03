import Link from 'next/link';
import { Button, Card, Chip, EmptyState, PageHeader } from '@/components/ui';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel, lagosLocalToUtc, lagosTime } from '@/lib/time/lagos';
import { messageForCode } from '@/features/cancel/messages';
import { canPostTrips, listDriverTrips } from '@/features/trips/queries';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default async function DrivePage({ searchParams }: { searchParams: Promise<{ posted?: string; stopped?: string; e?: string }> }) {
  const { userId } = await requireVerified();
  const sp = await searchParams;
  const db = createAdminSupabase();
  const can = await canPostTrips(db, userId);
  if (!can.ok) {
    return (
      <main className="mx-auto w-full max-w-md p-4">
        <PageHeader title="Drive" />
        <Card>
          <p className="font-bold">Offer rides and share the cost</p>
          <p className="mt-1 text-sm text-muted">{can.message}</p>
          <div className="mt-4">
            <Button href="/driver/apply" full>Become a driver</Button>
          </div>
          <p className="mt-3 text-center text-sm">
            <Link href="/driver/status" className="font-semibold text-brand">Application status</Link>
          </p>
        </Card>
      </main>
    );
  }
  const trips = await listDriverTrips(db, userId);

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Your trips" />
      {sp.posted === '1' && <p role="status" className="mb-3 text-sm font-semibold text-brand">Trip posted.</p>}
      {sp.stopped === '1' && <p role="status" className="mb-3 text-sm font-semibold text-brand">Trip stopped. Upcoming departures were cancelled.</p>}
      {messageForCode(sp.e) && <p role="alert" className="mb-3 text-sm font-semibold text-danger">{messageForCode(sp.e)}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button href="/drive/new" full>Offer a ride</Button>
        <Button href="/drive/requests" variant="outline" full>Seat requests</Button>
      </div>
      <p className="mt-3 flex gap-4 text-sm font-semibold">
        <Link href="/drive/earnings" className="text-brand">Earnings</Link>
        <Link href="/driver/status" className="text-brand">Application status</Link>
      </p>
      {trips.length === 0 && (
        <div className="mt-4">
          <EmptyState title="No trips yet">You have not posted any trips yet.</EmptyState>
        </div>
      )}
      <ul className="mt-4 space-y-3">
        {trips.map((t) => (
          <Card as="li" key={t.id}>
            <Link href={`/drive/trips/${t.id}`} className="break-words font-bold text-brand">
              {t.stops.map((s) => s.name).join(' → ')}
            </Link>
            <p className="mt-1 text-sm">
              {t.departureTime} ·{' '}
              {t.kind === 'one_off' ? (t.oneOffDate ? lagosDateLabel(lagosLocalToUtc(t.oneOffDate, '12:00')) : '') : t.daysOfWeek.map((d) => DAY_NAMES[d - 1]).join(', ')}
            </p>
            <p className="text-sm text-muted">{t.seatsOffered} seats · {formatNaira(t.ratePerKmKobo)}/km</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip tone="muted">{t.kind === 'one_off' ? 'One-off' : 'Repeating'}</Chip>
              {t.womenOnly && <Chip tone="women">Women only</Chip>}
              {t.companyPaused && <Chip tone="muted">Company trip paused: you&apos;re no longer in the company</Chip>}
              {t.status === 'stopped' && <Chip tone="muted">Stopped</Chip>}
            </div>
            <p className="mt-2 text-sm text-muted">
              {t.nextDepartureAt
                ? `Next departure: ${lagosDateLabel(new Date(t.nextDepartureAt))} ${lagosTime(new Date(t.nextDepartureAt))}`
                : 'No upcoming departures'}
            </p>
          </Card>
        ))}
      </ul>
    </main>
  );
}
