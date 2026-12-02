import Link from 'next/link';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { parsePeriod, quoteBooking } from '@/features/booking/quote';
import { messageForCode } from '@/features/booking/messages';
import { startBookingAction } from '@/features/booking/actions';

type SP = { i?: string; p?: string; d?: string; period?: string; error?: string };

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { userId } = await requireVerified();
  const sp = await searchParams;
  const input = { instanceId: String(sp.i ?? ''), pickupPosition: Number(sp.p), dropoffPosition: Number(sp.d), period: parsePeriod(String(sp.period ?? 'day')) };
  const result = await quoteBooking({ db: createAdminSupabase() }, userId, input);
  const error = messageForCode(sp.error);

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Checkout</h1>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {!result.ok ? (
        <>
          <p role="alert" className="mt-4 text-red-700">{result.message}</p>
          <Link href="/search" className="mt-4 block underline">Back to search</Link>
        </>
      ) : (
        <>
          <ul className="mt-4 space-y-2">
            {result.quote.lines.map((l) => (
              <li key={l.instanceId} className="flex justify-between">
                <span>{lagosDate(l.pickupAt)} {lagosTime(l.pickupAt)}</span>
                <span>{formatNaira(l.seatPriceKobo)} + {formatNaira(l.bookingFeeKobo)} fee</span>
              </li>
            ))}
          </ul>
          {result.quote.skipped.length > 0 && (
            <div className="mt-4 text-sm text-gray-700">
              <p>Not included:</p>
              <ul>
                {result.quote.skipped.map((s) => (
                  <li key={s.departureAt.toISOString()}>
                    {lagosDate(s.departureAt)} {lagosTime(s.departureAt)} · {s.reason === 'full' ? 'No seats left' : 'You already have a seat'}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-4 text-lg font-medium">Total {formatNaira(result.quote.totalKobo)}</p>
          <p className="text-sm text-gray-600">Your seats are held for 15 minutes while you pay.</p>
          <form action={startBookingAction} className="mt-4">
            <input type="hidden" name="i" value={input.instanceId} />
            <input type="hidden" name="p" value={input.pickupPosition} />
            <input type="hidden" name="d" value={input.dropoffPosition} />
            <input type="hidden" name="period" value={input.period} />
            <input type="hidden" name="total" value={result.quote.totalKobo} />
            <button type="submit" className="w-full rounded bg-black p-3 text-white">Pay {formatNaira(result.quote.totalKobo)}</button>
          </form>
        </>
      )}
    </main>
  );
}
