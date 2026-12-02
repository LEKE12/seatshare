'use server';

import { redirect } from 'next/navigation';
import { requireActive } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getNotifier } from '@/features/notify/get-notifier';
import { cancelBookingAsPassenger, cancelInstanceAsDriver, cancelRemainingAsPassenger, stopTripAsDriver } from './cancel';
import { codeForMessage } from './messages';

const text = (f: FormData, k: string) => String(f.get(k) ?? '');
const UUID = /^[0-9a-f-]{36}$/i;

function deps() {
  const db = createAdminSupabase();
  return { db, notifier: getNotifier(db) };
}

export async function cancelBookingAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const result = formData.get('all') === '1'
    ? await cancelRemainingAsPassenger(deps(), userId, text(formData, 'payment'))
    : await cancelBookingAsPassenger(deps(), userId, text(formData, 'booking'));
  if (!result.ok) redirect(`/bookings?e=${codeForMessage(result.message)}`);
  redirect('/bookings?cancelled=1');
}

export async function cancelInstanceAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const tripId = text(formData, 'trip');
  const back = UUID.test(tripId) ? `/drive/trips/${tripId}` : '/drive';
  const result = await cancelInstanceAsDriver(deps(), userId, text(formData, 'instance'));
  if (!result.ok) redirect(`${back}?e=${codeForMessage(result.message)}`);
  redirect(`${back}?cancelled=1`);
}

export async function stopTripAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const result = await stopTripAsDriver(deps(), userId, text(formData, 'trip'));
  if (!result.ok) redirect(`/drive?e=${codeForMessage(result.message)}`);
  redirect('/drive?stopped=1');
}
