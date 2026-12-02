import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { VerifyForm } from './verify-form';

export default async function VerifyPage() {
  const { userId } = await requireUser('/onboarding/verify');
  const { data } = await createAdminSupabase()
    .from('profiles').select('consent_at, verification_status').eq('id', userId).single();
  if (data?.verification_status === 'verified') redirect('/profile');
  if (!data?.consent_at) redirect('/onboarding/consent');

  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="text-2xl font-semibold">Verify your identity</h1>
      <p className="mt-1 text-gray-600">Enter your NIN and take a clear selfie.</p>
      <VerifyForm />
    </main>
  );
}
