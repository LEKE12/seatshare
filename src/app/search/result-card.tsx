import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import type { SearchResult } from '@/features/search/search';
import { reputationLabel } from '@/features/reviews/format';

export function ResultCard({ r }: { r: SearchResult }) {
  return (
    <div className="flex gap-3">
      {r.driverPhotoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={r.driverPhotoUrl} alt={`${r.driverName} photo`} className="h-12 w-12 rounded-full object-cover" />
      )}
      <div className="flex-1">
        <p className="font-medium">{r.driverName} <span className="text-sm text-gray-600">{reputationLabel(r.rating)}</span></p>
        <p className="text-sm text-gray-700">{r.car}</p>
        <p className="mt-1">{r.pickupName} → {r.dropoffName}</p>
        <p className="text-sm text-gray-700">Pickup {lagosDate(r.pickupAt)} {lagosTime(r.pickupAt)}</p>
        <p className="mt-1">
          {formatNaira(r.seatPriceKobo)} per seat + {formatNaira(r.bookingFeeKobo)} booking fee · {r.seatsLeft} seat{r.seatsLeft === 1 ? '' : 's'} left
        </p>
        {r.flags.length > 0 && <p className="text-sm text-gray-600">{r.flags.join(' · ')}</p>}
      </div>
    </div>
  );
}
