import 'server-only';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';

export async function requireUser(next?: string): Promise<{ userId: string; phone: string | null }> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    const target = next ?? (await headers()).get('x-pathname') ?? '/profile';
    redirect(`/login?next=${encodeURIComponent(target)}`);
  }
  return { userId: data.user.id, phone: data.user.phone ? (data.user.phone.startsWith('+') ? data.user.phone : `+${data.user.phone}`) : null };
}
