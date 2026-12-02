import 'server-only';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';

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
