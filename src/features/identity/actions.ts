'use server';

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { env } from '@/lib/env';
import { getIdentityProvider } from './get-provider';
import { recordConsent, verifyPerson, type VerifyPersonOutcome } from './verify-person';

export async function acceptConsent(): Promise<void> {
  const { userId } = await requireUser('/onboarding/consent');
  await recordConsent(createAdminSupabase(), userId);
  redirect('/onboarding/verify');
}

export async function submitVerification(formData: FormData): Promise<VerifyPersonOutcome> {
  const { userId } = await requireUser('/onboarding/verify');
  const nin = String(formData.get('nin') ?? '').trim();
  const file = formData.get('selfie');
  if (!(file instanceof File)) return { status: 'retry', message: 'Please take a clear selfie.' };
  const selfie = new Uint8Array(await file.arrayBuffer());
  return verifyPerson(
    { db: createAdminSupabase(), provider: getIdentityProvider(), ninSecret: env.NIN_HASH_SECRET },
    { userId, nin, selfie, selfieContentType: file.type },
  );
}
