import { Button, Card, Chip, PageHeader } from '@/components/ui';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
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
  const free = result.ok && result.quote.totalKobo === 0;

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Checkout" />
      {error && <p role="alert" className="mb-3 text-danger">{error}</p>}
      {!result.ok ? (
        <Card>
          <p role="alert" className="text-danger">{result.message}</p>
          <div className="mt-4"><Button href="/search" variant="outline" full>Back to search</Button></div>
        </Card>
      ) : (
        <>
          <ul className="space-y-2 rounded-2xl border border-line bg-white p-4 text-sm">
            {result.quote.lines.map((l) => (
              <li key={l.instanceId} className="flex justify-between gap-3">
                <span>{lagosDateLabel(l.pickupAt)} {lagosTime(l.pickupAt)}</span>
                <span className="text-right">
                  {formatNaira(l.seatPriceKobo)} + {formatNaira(l.bookingFeeKobo)} fee
                  {l.subsidyKobo > 0 && (
                    <span className="block text-xs font-semibold text-accent-ink">−{formatNaira(l.subsidyKobo)} {result.quote.companyName}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <Card className="mt-3">
          {result.quote.skipped.length > 0 && (
            <div className="mb-4 text-sm text-muted">
              <p>Not included:</p>
              <ul>
                {result.quote.skipped.map((s) => (
                  <li key={s.departureAt.toISOString()}>
                    {lagosDateLabel(s.departureAt)} {lagosTime(s.departureAt)} · {s.reason === 'full' ? 'No seats left' : 'You already have a seat'}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.quote.companyName && result.quote.subsidyKobo > 0 && (
            <div className="mb-2"><Chip tone="accent">{result.quote.companyName} covers {formatNaira(result.quote.subsidyKobo)}</Chip></div>
          )}
          {result.quote.note && <p className="mb-3 text-sm text-muted">{result.quote.note}</p>}
          <p className="text-xl font-bold">{free ? 'Nothing to pay' : `Total ${formatNaira(result.quote.totalKobo)}`}</p>
          {result.quote.busSavingKobo !== null && (
            <div className="mt-2"><Chip tone="accent">Save {formatNaira(result.quote.busSavingKobo)} vs bus</Chip></div>
          )}
          <p className="mt-2 text-sm text-muted">
            {free ? 'Your company covers the whole fare.' : 'Your seats are held for 15 minutes while you pay.'}
          </p>
          <form action={startBookingAction} className="mt-4">
            <input type="hidden" name="i" value={input.instanceId} />
            <input type="hidden" name="p" value={input.pickupPosition} />
            <input type="hidden" name="d" value={input.dropoffPosition} />
            <input type="hidden" name="period" value={input.period} />
            <input type="hidden" name="total" value={result.quote.totalKobo} />
            <Button type="submit" full>{free ? 'Confirm booking' : `Pay ${formatNaira(result.quote.totalKobo)}`}</Button>
          </form>
          </Card>
        </>
      )}
    </main>
  );
}
