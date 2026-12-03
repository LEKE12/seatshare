import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { AppBar } from './app-bar';
import { BottomNav, ShellBody } from './bottom-nav';

async function viewer(): Promise<{ signedIn: boolean; name: string }> {
  try {
    const { data } = await (await createServerSupabase()).auth.getUser();
    if (!data.user) return { signedIn: false, name: '' };
    const { data: p } = await createAdminSupabase()
      .from('profiles')
      .select('first_name, last_name')
      .eq('id', data.user.id)
      .maybeSingle();
    return { signedIn: true, name: `${p?.first_name ?? ''} ${p?.last_name ?? ''}`.trim() };
  } catch {
    return { signedIn: false, name: '' };
  }
}

export async function AppShell({ children }: { children: React.ReactNode }) {
  const { signedIn, name } = await viewer();
  return (
    <>
      <AppBar signedIn={signedIn} name={name} />
      <ShellBody signedIn={signedIn}>{children}</ShellBody>
      <BottomNav signedIn={signedIn} />
    </>
  );
}
