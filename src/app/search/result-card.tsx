import Link from 'next/link';
import { formatNaira } from '@/lib/money';
import { lagosTime } from '@/lib/time/lagos';
import type { SearchResult } from '@/features/search/search';
import { reputationLabel } from '@/features/reviews/format';
import { Avatar, Card, Chip } from '@/components/ui';

export function ResultCard({ r }: { r: SearchResult }) {
  return (
    <Card as="article" className="relative">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-bold">{lagosTime(r.pickupAt)}</p>
          <p className="break-words text-sm">{r.pickupName} → {r.dropoffName}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-bold">{formatNaira(r.seatPriceKobo)} per seat</p>
          <p className="text-xs text-muted">{r.seatsLeft} seat{r.seatsLeft === 1 ? '' : 's'} left</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {r.companyName && r.visibility !== 'public' && <Chip tone="brand">{r.companyName} staff</Chip>}
        {r.busSavingKobo !== null && <Chip tone="accent">Save {formatNaira(r.busSavingKobo)} vs bus</Chip>}
        {r.womenOnly && <Chip tone="women">Women only</Chip>}
        {r.flags.map((f) => <Chip key={f} tone="muted">{f}</Chip>)}
        <Chip tone="muted">{r.bookingMode === 'instant' ? 'Instant booking' : 'Driver approves'}</Chip>
      </div>
      <div className="mt-3 flex items-center gap-2.5 border-t border-line pt-3">
        <Avatar name={r.driverName} photoUrl={r.driverPhotoUrl} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold">
            <span className="break-words">{r.driverName}</span>
            <Chip tone="brand">Verified</Chip>
            <span className="text-xs font-normal text-muted">{reputationLabel(r.rating)}</span>
          </p>
          {r.car && <p className="break-words text-xs text-muted">{r.car}</p>}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {r.bookingFeeKobo === 0 ? 'No booking fee for company staff' : `+ ${formatNaira(r.bookingFeeKobo)} booking fee at checkout`}
      </p>
      <Link
        href={`/trips/${r.instanceId}?p=${r.pickupPosition}&d=${r.dropoffPosition}`}
        className="absolute inset-0 rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
      >
        <span className="sr-only">View ride</span>
      </Link>
    </Card>
  );
}
