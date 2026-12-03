import { notFound, redirect } from 'next/navigation';
import { env, isDevToolsEnabled } from '@/lib/env';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { Button, Card, PageHeader } from '@/components/ui';
import { signWebhook } from '@/features/booking/payments/signature';
import { isCompanyReference } from '@/features/companies/billing';
import { getMembership } from '@/features/companies/queries';

type DevPayment = { reference: string; amount_kobo: number; status: string; returnUrl: string };

/**
 * The payment must belong to the signed-in user (a company payment: to their company, as its admin); anything else is a 404.
 * Only exists with the fake provider.
 */
async function ownPayment(reference: string): Promise<DevPayment> {
  if (!isDevToolsEnabled() || env.PAYMENT_PROVIDER !== 'fake') notFound();
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  if (isCompanyReference(reference)) {
    const { data } = await db
      .from('company_payments').select('reference, amount_kobo, status, company_id').eq('reference', reference).maybeSingle();
    const m = await getMembership(db, userId);
    if (!data || !m || m.role !== 'admin' || m.companyId !== data.company_id) notFound();
    return { ...data, returnUrl: `/company/billing?reference=${encodeURIComponent(reference)}` };
  }
  const { data } = await db
    .from('payments').select('reference, amount_kobo, status, passenger_id').eq('reference', reference).maybeSingle();
  if (!data || data.passenger_id !== userId) notFound();
  return { ...data, returnUrl: `/bookings/return?reference=${encodeURIComponent(reference)}` };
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
  redirect(pay.returnUrl);
}

export default async function DevPayPage({ params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params;
  const pay = await ownPayment(reference);
  if (pay.status !== 'initialized') redirect(pay.returnUrl);
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Test payment" />
      <Card>
        <p className="text-sm text-muted">This is a test payment. No real money moves.</p>
        <p className="mt-2 text-lg font-bold">Amount: {formatNaira(Number(pay.amount_kobo))}</p>
        <form action={completeCharge} className="mt-4 space-y-2">
          <input type="hidden" name="reference" value={reference} />
          <Button type="submit" name="outcome" value="success" full>Pay (test)</Button>
          <Button type="submit" name="outcome" value="failed" variant="outline" full>Fail (test)</Button>
        </form>
      </Card>
    </main>
  );
}
