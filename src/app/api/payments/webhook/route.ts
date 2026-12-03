import { webhookSecret } from '@/lib/env';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getPaymentProvider } from '@/features/booking/payments/get-provider';
import { getNotifier } from '@/features/notify/get-notifier';
import { handlePaymentWebhook } from '@/features/booking/payments/webhook';

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  const db = createAdminSupabase();
  return handlePaymentWebhook(
    { db, payments: getPaymentProvider(db), notifier: getNotifier(db) },
    { raw, signature: request.headers.get('x-paystack-signature'), secret: webhookSecret() },
  );
}
