import { notFound, redirect } from 'next/navigation';
import { env } from '@/lib/env';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { signWebhook } from '@/features/booking/payments/signature';

/** The payment must belong to the signed-in user; anything else is a 404. Only exists with the fake provider. */
async function ownPayment(reference: string) {
  if (env.PAYMENT_PROVIDER !== 'fake') notFound();
  const { userId } = await requireUser();
  const { data } = await createAdminSupabase()
    .from('payments').select('reference, amount_kobo, status, passenger_id').eq('reference', reference).maybeSingle();
  if (!data || data.passenger_id !== userId) notFound();
  return data;
}

async function completeCharge(formData: FormData): Promise<void> {
  'use server';
  const reference = String(formData.get('reference') ?? '');
  const outcome = formData.get('outcome') === 'failed' ? 'failed' : 'success';
  const pay = await ownPayment(reference);
  const db = createAdminSupabase();
  if (pay.status === 'initialized') {
    await db.from('fake_payment_charges').upsert({ reference, amount_kobo: pay.amount_kobo, status: outcome }, { onConflict: 'reference', ignoreDuplicates: true });
    const body = JSON.stringify({
      event: outcome === 'success' ? 'charge.success' : 'charge.failed',
      data: { reference, amount: pay.amount_kobo, status: outcome },
    });
    await fetch(`${env.APP_URL}/api/payments/webhook`, {
      method: 'POST', body, headers: { 'content-type': 'application/json', 'x-paystack-signature': signWebhook(body, env.PAYMENT_SECRET_KEY) },
    });
  }
  redirect(`/bookings/return?reference=${encodeURIComponent(reference)}`);
}

export default async function DevPayPage({ params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params;
  const pay = await ownPayment(reference);
  if (pay.status !== 'initialized') redirect(`/bookings/return?reference=${encodeURIComponent(reference)}`);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Test payment</h1>
      <p className="mt-2">Amount: {formatNaira(Number(pay.amount_kobo))}</p>
      <form action={completeCharge} className="mt-4 space-y-2">
        <input type="hidden" name="reference" value={reference} />
        <button type="submit" name="outcome" value="success" className="w-full rounded bg-black p-3 text-white">Pay (test)</button>
        <button type="submit" name="outcome" value="failed" className="w-full rounded border p-3">Fail (test)</button>
      </form>
    </main>
  );
}
