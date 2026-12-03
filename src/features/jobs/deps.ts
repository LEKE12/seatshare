import { createAdminSupabase } from '@/lib/supabase/admin';
import { getNotifier } from '@/features/notify/get-notifier';
import { getPaymentProvider } from '@/features/booking/payments/get-provider';
import type { JobDeps } from './run';

/** Job dependencies from the env-selected providers, using the service-role client. */
export function buildJobDeps(): JobDeps {
  const db = createAdminSupabase();
  return { db, notifier: getNotifier(db), payments: getPaymentProvider(db) };
}
