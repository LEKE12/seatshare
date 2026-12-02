import Link from 'next/link';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { lagosDate } from '@/lib/time/lagos';
import { getMapsProvider } from '@/features/maps/get-provider';
import { searchTrips } from '@/features/search/search';
import { PlacePicker } from './place-picker';
import { ResultCard } from './result-card';

type SP = { from?: string; to?: string; date?: string; time?: string; women?: string };

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const supabase = await createServerSupabase();
  const viewerId = (await supabase.auth.getUser()).data.user?.id ?? null;
  const db = createAdminSupabase();
  const maps = getMapsProvider();
  let isWoman = false;
  if (viewerId) {
    const { data } = await db.from('profiles').select('gender, verification_status').eq('id', viewerId).maybeSingle();
    isWoman = data?.gender === 'female' && data.verification_status === 'verified';
  }
  const date = sp.date || lagosDate(new Date());
  const searched = Boolean(sp.from || sp.to);
  const outcome = searched
    ? await searchTrips({ db, maps }, viewerId, {
        fromPlaceId: sp.from ?? '', toPlaceId: sp.to ?? '', date, time: sp.time || undefined, womenDriversOnly: sp.women === 'on',
      })
    : null;
  const [fromPlace, toPlace] = await Promise.all([
    sp.from ? maps.getPlace(sp.from) : null,
    sp.to ? maps.getPlace(sp.to) : null,
  ]);
  const input = 'mt-1 w-full rounded border border-gray-300 p-2';

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Find a ride</h1>
      <form method="get" action="/search" className="mt-4 space-y-4">
        <PlacePicker label="From" name="from" initial={fromPlace ? { id: fromPlace.id, name: fromPlace.name } : null} />
        <PlacePicker label="To" name="to" initial={toPlace ? { id: toPlace.id, name: toPlace.name } : null} />
        <label className="block">Date
          <input name="date" type="date" defaultValue={date} required className={input} />
        </label>
        <label className="block">Time (optional)
          <input name="time" type="time" defaultValue={sp.time ?? ''} className={input} />
        </label>
        {isWoman && (
          <label className="block"><input type="checkbox" name="women" defaultChecked={sp.women === 'on'} /> Women drivers only</label>
        )}
        <button type="submit" className="w-full rounded bg-black p-3 text-white">Search</button>
      </form>
      {outcome && !outcome.ok && <p role="alert" className="mt-4 text-red-700">{outcome.message}</p>}
      {outcome?.ok && outcome.results.length === 0 && <p className="mt-6 text-gray-600">No rides found. Try another date or time.</p>}
      {outcome?.ok && (
        <ul className="mt-6 space-y-4">
          {outcome.results.map((r) => (
            <li key={r.instanceId} className="rounded border border-gray-200 p-4">
              <ResultCard r={r} />
              <Link href={`/trips/${r.instanceId}?p=${r.pickupPosition}&d=${r.dropoffPosition}`} className="mt-3 block rounded bg-black p-2 text-center text-white">
                View ride
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
