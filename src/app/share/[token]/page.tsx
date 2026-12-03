import type { Metadata } from 'next';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readShareLink } from '@/features/safety/share';
import { ShareLive } from './live';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Live trip',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const trip = await readShareLink(createAdminSupabase(), token, new Date());
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <h1 className="text-2xl font-bold tracking-tight">Live trip</h1>
      <ShareLive token={token} initial={trip} />
    </main>
  );
}
