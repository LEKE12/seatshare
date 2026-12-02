import { env } from '@/lib/env';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { getPaymentProvider } from '@/features/booking/payments/get-provider';
import { getNotifier } from '@/features/notify/get-notifier';
import { verifyWebhookSignature } from '@/features/booking/payments/signature';

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  if (!verifyWebhookSignature(raw, request.headers.get('x-paystack-signature'), env.PAYMENT_SECRET_KEY)) {
    return new Response('invalid signature', { status: 401 });
  }
  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response('ok');
  }
  const e = event as { event?: unknown; data?: { reference?: unknown } } | null;
  const reference = e?.data?.reference;
  // Unknown events and references are acknowledged so the provider does not retry forever.
  if ((e?.event !== 'charge.success' && e?.event !== 'charge.failed') || typeof reference !== 'string') {
    return new Response('ok');
  }
  const db = createAdminSupabase();
  await confirmPayment({ db, payments: getPaymentProvider(db), notifier: getNotifier(db) }, reference);
  return new Response('ok');
}
