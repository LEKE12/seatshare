import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
import { Button, Card, Chip, PageHeader } from '@/components/ui';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { listMyBookings, listRequestsOfPayment } from '@/features/booking/my-bookings';
import { getPaymentProvider } from '@/features/booking/payments/get-provider';
import { getNotifier } from '@/features/notify/get-notifier';
import { InstallHint } from '@/components/shell/install-hint';
import { returnReference, type SearchParamValue } from '@/lib/search-params';

async function capturedKobo(db: ReturnType<typeof createAdminSupabase>, paymentId: string): Promise<number> {
  const { data } = await db.from('ledger_entries').select('debit_kobo').eq('payment_id', paymentId).eq('account', 'paystack_cash');
  return (data ?? []).reduce((a, r) => a + Number(r.debit_kobo), 0);
}

export default async function ReturnPage(
  { searchParams }: { searchParams: Promise<{ reference?: SearchParamValue; trxref?: SearchParamValue }> },
) {
  const { userId } = await requireUser();
  const reference = returnReference(await searchParams) ?? '';
  const db = createAdminSupabase();
  const { data: pay } = await db.from('payments').select('id, passenger_id').eq('reference', reference).maybeSingle();
  if (!pay || pay.passenger_id !== userId) notFound();

  await confirmPayment({ db, payments: getPaymentProvider(db), notifier: getNotifier(db) }, reference); // idempotent
  const { data: payment } = await db.from('payments').select('status, failure_reason, amount_kobo').eq('id', pay.id).single();
  const { data: rows } = await db
    .from('bookings')
    .select('id, status, seat_price_kobo, booking_fee_kobo, subsidy_kobo')
    .eq('payment_id', pay.id);
  const bookings = rows ?? [];
  const confirmedIds = new Set(bookings.filter((b) => b.status === 'confirmed').map((b) => b.id));
  const confirmed = confirmedIds.size > 0 ? (await listMyBookings(db, userId, ['confirmed'])).filter((b) => confirmedIds.has(b.id)) : [];
  const requested = payment?.status === 'success' ? await listRequestsOfPayment(db, userId, pay.id) : [];
  const expiresAt = requested.map((b) => b.expiresAt).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime())[0];
  const refund = bookings.filter((b) => b.status === 'refund_due').reduce((a, b) => a + Number(b.seat_price_kobo) - Number(b.subsidy_kobo) + Number(b.booking_fee_kobo), 0);

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title={Number(payment?.amount_kobo) === 0 ? 'Your booking' : 'Your payment'} />
      <Card className="space-y-3">
        {payment?.status === 'failed' && (payment.failure_reason === 'amount_mismatch' || payment.failure_reason === 'paid_after_failure') && (
          <p role="alert" className="text-danger">
            Your payment didn&apos;t match the booking; {formatNaira(await capturedKobo(db, pay.id))} will be refunded.
          </p>
        )}
        {payment?.status === 'failed' && payment.failure_reason !== 'amount_mismatch' && payment.failure_reason !== 'paid_after_failure' && <p role="alert" className="text-danger">Payment failed — no money was taken.</p>}
        {payment?.status === 'initialized' && (
          <p>
            Waiting for payment confirmation…{' '}
            <Link href={`/bookings/return?reference=${encodeURIComponent(reference)}`} className="font-semibold text-brand underline">Refresh</Link>
          </p>
        )}
        {payment?.status === 'success' && confirmed.length > 0 && (
          <>
            <p className="flex items-center gap-2 font-semibold"><Chip tone="brand">Confirmed</Chip> Your rides are confirmed.</p>
            <ul className="space-y-1 text-sm">
              {confirmed.map((b) => (
                <li key={b.id}>{lagosDateLabel(b.pickupAt)} {lagosTime(b.pickupAt)} · {b.pickupName} → {b.dropoffName}</li>
              ))}
            </ul>
          </>
        )}
        {requested.length > 0 && (
          <p>
            Request sent — waiting for the driver to accept.{expiresAt ? ` Expires ${lagosTime(expiresAt)}` : ''}
          </p>
        )}
        {refund > 0 && (
          <p>Some rides filled up before your payment arrived; {formatNaira(refund)} will be refunded.</p>
        )}
      </Card>
      {payment?.status === 'success' && confirmed.length > 0 && <div className="mt-4"><InstallHint /></div>}
      <div className="mt-4"><Button href="/bookings" full>My bookings</Button></div>
    </main>
  );
}
