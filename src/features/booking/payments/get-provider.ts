import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { FakePaymentProvider } from './fake-provider';
import type { PaymentProvider } from './provider';

export function getPaymentProvider(db: SupabaseClient): PaymentProvider {
  switch (env.PAYMENT_PROVIDER) {
    case 'fake':
      return new FakePaymentProvider(db);
  }
}
