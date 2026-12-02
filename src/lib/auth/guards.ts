import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { accountBlockMessage, codeForMessage, mayAnswerRideCheck } from './account-status';
import { NotAdminError, assertAdmin } from '@/features/admin/review';

export async function requireUser(next?: string): Promise<{ userId: string; phone: string | null }> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    const target = next ?? (await headers()).get('x-pathname') ?? '/profile';
    redirect(`/login?next=${encodeURIComponent(target)}`);
  }
  return { userId: data.user.id, phone: data.user.phone ? (data.user.phone.startsWith('+') ? data.user.phone : `+${data.user.phone}`) : null };
}

export async function requireVerified(): Promise<{ userId: string }> {
  const { userId } = await requireUser();
  const { data } = await createAdminSupabase()
    .from('profiles')
    .select('verification_status, consent_at')
    .eq('id', userId)
    .single();
  if (data?.verification_status !== 'verified') {
    redirect(data?.consent_at ? '/onboarding/verify' : '/onboarding/consent');
  }
  return { userId };
}

/** Verified identity and an active account. Paused or removed users are sent to /profile with a fixed message code. */
export async function requireActive(): Promise<{ userId: string }> {
  const { userId } = await requireVerified();
  const { data, error } = await createAdminSupabase().from('profiles').select('status').eq('id', userId).single();
  // Fail closed: an unreadable or missing profile never counts as active.
  if (error || !data) redirect(`/login?next=${encodeURIComponent('/profile')}`);
  const blocked = accountBlockMessage(data.status);
  if (blocked) redirect(`/profile?e=${codeForMessage(blocked)}`);
  return { userId };
}

/** Verified identity and an account that is active or paused (not removed). For answering about a ride already taken. */
export async function requireActiveOrPaused(): Promise<{ userId: string }> {
  const { userId } = await requireVerified();
  const { data, error } = await createAdminSupabase().from('profiles').select('status').eq('id', userId).single();
  // Fail closed: an unreadable or missing profile never counts.
  if (error || !data) redirect(`/login?next=${encodeURIComponent('/profile')}`);
  if (!mayAnswerRideCheck(data.status)) redirect(`/profile?e=${codeForMessage(accountBlockMessage(data.status) ?? '')}`);
  return { userId };
}

/** Non-admins (and signed-out users, via requireUser) never learn the admin pages exist: they get a 404. */
export async function requireAdmin(): Promise<{ userId: string }> {
  const { userId } = await requireUser();
  try {
    await assertAdmin(createAdminSupabase(), userId);
  } catch (e) {
    if (e instanceof NotAdminError) notFound();
    throw e;
  }
  return { userId };
}
