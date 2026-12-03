'use server';

import { redirect } from 'next/navigation';
import { createServerSupabase } from '@/lib/supabase/server';

/** Ends the session on this device and returns to the home page. */
export async function logOutAction(): Promise<void> {
  const supabase = await createServerSupabase();
  await supabase.auth.signOut({ scope: 'local' });
  redirect('/');
}
