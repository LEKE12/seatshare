import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { acceptConsent } from '@/features/identity/actions';

export default async function ConsentPage() {
  const { userId } = await requireUser('/onboarding/consent');
  const { data } = await createAdminSupabase().from('profiles').select('consent_at').eq('id', userId).single();
  if (data?.consent_at) redirect('/onboarding/verify');

  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="text-2xl font-semibold">Privacy notice</h1>
      <p className="mt-2 text-gray-600">
        SeatShare checks every member&apos;s identity so riders and drivers can trust each other. Under the Nigeria Data
        Protection Act 2023 we need your consent first.
      </p>
      <h2 className="mt-4 font-medium">What we collect</h2>
      <ul className="mt-1 list-disc pl-5 text-gray-700">
        <li>The result of your NIN check, with your name, date of birth and gender from that record</li>
        <li>A selfie, which we compare with your NIN photo and then use as your profile photo</li>
      </ul>
      <h2 className="mt-4 font-medium">Why</h2>
      <p className="mt-1 text-gray-700">To confirm you are a real adult and to keep one account per person.</p>
      <h2 className="mt-4 font-medium">Your NIN</h2>
      <p className="mt-1 text-gray-700">We do not store your full NIN, only a one-way fingerprint and its last 4 digits.</p>
      <h2 className="mt-4 font-medium">Deletion</h2>
      <p className="mt-1 text-gray-700">To have your data deleted, contact privacy@seatshare.example.</p>
      <form action={acceptConsent}>
        <button type="submit" className="mt-6 w-full rounded bg-black p-3 text-white">I agree</button>
      </form>
    </main>
  );
}
