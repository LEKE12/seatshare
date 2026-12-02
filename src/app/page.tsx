import Link from 'next/link';
import { createServerSupabase } from '@/lib/supabase/server';

export default async function Home() {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getUser();
  return (
    <main className="mx-auto flex w-full max-w-md flex-col items-start p-6">
      <h1 className="text-3xl font-semibold">SeatShare</h1>
      <p className="mt-3 text-lg text-gray-700">Share your commute across Lagos — verified drivers, verified passengers.</p>
      <Link href={data.user ? '/profile' : '/login'} className="mt-6 block w-full rounded bg-black p-3 text-center text-white">
        {data.user ? 'Go to your profile' : 'Log in / Sign up'}
      </Link>
    </main>
  );
}
