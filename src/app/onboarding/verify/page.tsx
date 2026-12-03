import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Card } from '@/components/ui';
import { VerifyForm } from './verify-form';

export default async function VerifyPage() {
  const { userId } = await requireUser('/onboarding/verify');
  const { data } = await createAdminSupabase()
    .from('profiles').select('consent_at, verification_status').eq('id', userId).single();
  if (data?.verification_status === 'verified') redirect('/profile');
  if (!data?.consent_at) redirect('/onboarding/consent');

  return (
    <main className="mx-auto w-full max-w-md space-y-3 p-4">
      <p className="text-sm font-semibold text-brand">Step 2 of 2</p>
      <Card className="p-5">
        <h1 className="text-xl font-bold tracking-tight">Verify your identity</h1>
        <p className="mt-1 text-sm text-muted">Enter your NIN and take a clear selfie.</p>
        <VerifyForm />
      </Card>
    </main>
  );
}
