import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { acceptConsent } from '@/features/identity/actions';
import { Button, Card } from '@/components/ui';

export default async function ConsentPage() {
  const { userId } = await requireUser('/onboarding/consent');
  const { data } = await createAdminSupabase().from('profiles').select('consent_at').eq('id', userId).single();
  if (data?.consent_at) redirect('/onboarding/verify');

  return (
    <main className="mx-auto w-full max-w-md space-y-3 p-4">
      <p className="text-sm font-semibold text-brand">Step 1 of 2</p>
      <Card className="p-5">
        <h1 className="text-xl font-bold tracking-tight">Privacy notice</h1>
        <p className="mt-2 text-sm text-muted">
          SeatShare checks every member&apos;s identity so riders and drivers can trust each other. Under the Nigeria Data
          Protection Act 2023 we need your consent first.
        </p>
        <h2 className="mt-4 font-semibold">What we collect</h2>
        <ul className="mt-1 list-disc pl-5 text-sm text-muted">
          <li>The result of your NIN check, with your name, date of birth and gender from that record</li>
          <li>A selfie, which we compare with your NIN photo and then use as your profile photo</li>
        </ul>
        <h2 className="mt-4 font-semibold">Why</h2>
        <p className="mt-1 text-sm text-muted">To confirm you are a real adult and to keep one account per person.</p>
        <h2 className="mt-4 font-semibold">Your NIN</h2>
        <p className="mt-1 text-sm text-muted">We do not store your full NIN, only a one-way fingerprint and its last 4 digits.</p>
        <h2 className="mt-4 font-semibold">Deletion</h2>
        <p className="mt-1 text-sm text-muted">To have your data deleted, contact privacy@seatshare.example.</p>
      </Card>
      <form action={acceptConsent}>
        <Button type="submit" full>I agree</Button>
      </form>
    </main>
  );
}
