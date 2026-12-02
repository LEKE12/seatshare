import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { getMapsProvider } from '@/features/maps/get-provider';
import { getInstanceDetail } from '@/features/search/search';
import { ResultCard } from '@/app/search/result-card';

export default async function TripPage({
  params, searchParams,
}: { params: Promise<{ instanceId: string }>; searchParams: Promise<{ p?: string; d?: string }> }) {
  const { instanceId } = await params;
  const sp = await searchParams;
  const supabase = await createServerSupabase();
  const viewerId = (await supabase.auth.getUser()).data.user?.id ?? null;
  const db = createAdminSupabase();
  const detail = await getInstanceDetail({ db, maps: getMapsProvider() }, viewerId, instanceId, Number(sp.p), Number(sp.d));
  if (!detail) notFound();

  let verified = false;
  if (viewerId) {
    const { data } = await db.from('profiles').select('verification_status').eq('id', viewerId).maybeSingle();
    verified = data?.verification_status === 'verified';
  }

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Ride details</h1>
      <div className="mt-4 rounded border border-gray-200 p-4"><ResultCard r={detail.result} /></div>
      <h2 className="mt-6 font-medium">Stops</h2>
      <ol className="mt-2 space-y-1">
        {detail.stops.map((s) => (
          <li key={s.position} className={s.position === detail.pickupPosition || s.position === detail.dropoffPosition ? 'font-medium' : ''}>
            {lagosDate(s.at)} {lagosTime(s.at)} · {s.name}
          </li>
        ))}
      </ol>
      {/* Booking buttons arrive with Task 6. */}
      {!viewerId ? (
        <Link href={`/login?next=${encodeURIComponent(`/trips/${instanceId}?p=${sp.p}&d=${sp.d}`)}`} className="mt-6 block rounded bg-black p-3 text-center text-white">
          Log in to book
        </Link>
      ) : !verified ? (
        <Link href="/onboarding/verify" className="mt-6 block rounded bg-black p-3 text-center text-white">
          Verify your identity to book
        </Link>
      ) : null}
    </main>
  );
}
