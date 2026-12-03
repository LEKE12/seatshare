'use server';

import { redirect } from 'next/navigation';
import { requireActive } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getPaymentProvider } from './payments/get-provider';
import { getNotifier } from '@/features/notify/get-notifier';
import { parsePeriod } from './quote';
import { startBooking } from './start-booking';
import { codeForMessage } from './messages';

const text = (f: FormData, k: string) => String(f.get(k) ?? '');

export async function startBookingAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const db = createAdminSupabase();
  const input = {
    instanceId: text(formData, 'i'),
    pickupPosition: Number(text(formData, 'p')),
    dropoffPosition: Number(text(formData, 'd')),
    period: parsePeriod(text(formData, 'period')),
    expectedTotalKobo: Number(text(formData, 'total')),
  };
  const result = await startBooking({ db, payments: getPaymentProvider(db), notifier: getNotifier(db) }, userId, input);
  if (!result.ok) {
    const qs = new URLSearchParams({ i: input.instanceId, p: String(input.pickupPosition), d: String(input.dropoffPosition), period: input.period, error: codeForMessage(result.message) });
    redirect(`/checkout?${qs}`);
  }
  redirect(result.authorizationUrl);
}
