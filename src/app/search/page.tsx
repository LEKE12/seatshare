import { headers } from 'next/headers';
import { Button, Card, EmptyState, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { lagosDate } from '@/lib/time/lagos';
import { getMapsProvider } from '@/features/maps/get-provider';
import { getMembership } from '@/features/companies/queries';
import { recordSearch } from '@/features/metrics/record-search';
import { searchTrips } from '@/features/search/search';
import { PlacePicker } from './place-picker';
import { ResultCard } from './result-card';

type SP = { from?: string; to?: string; date?: string; time?: string; women?: string; company?: string };

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const supabase = await createServerSupabase();
  const viewerId = (await supabase.auth.getUser()).data.user?.id ?? null;
  const db = createAdminSupabase();
  const maps = getMapsProvider();
  let isWoman = false;
  const membership = viewerId ? await getMembership(db, viewerId) : null;
  if (viewerId) {
    const { data } = await db.from('profiles').select('gender, verification_status').eq('id', viewerId).maybeSingle();
    isWoman = data?.gender === 'female' && data.verification_status === 'verified';
  }
  const date = sp.date || lagosDate(new Date());
  const searched = Boolean(sp.from || sp.to);
  const outcome = searched
    ? await searchTrips({ db, maps }, viewerId, {
        fromPlaceId: sp.from ?? '', toPlaceId: sp.to ?? '', date, time: sp.time || undefined, womenDriversOnly: sp.women === 'on', companyOnly: membership !== null && sp.company === 'on',
      })
    : null;
  if (outcome?.ok) {
    // viewerKey is used only for in-memory repeat suppression; it is never stored.
    const viewerKey = viewerId ?? (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'anon';
    await recordSearch({ db }, {
      viewerKey, from: outcome.from, to: outcome.to, date, time: sp.time || undefined,
      outcome: outcome.outcome, companyOnly: membership !== null && sp.company === 'on',
    });
  }
  const [fromPlace, toPlace] = await Promise.all([
    sp.from ? maps.getPlace(sp.from) : null,
    sp.to ? maps.getPlace(sp.to) : null,
  ]);

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Find a ride" />
      <Card>
        <form method="get" action="/search" className="space-y-4">
          <PlacePicker label="From" name="from" initial={fromPlace ? { id: fromPlace.id, name: fromPlace.name } : null} />
          <PlacePicker label="To" name="to" initial={toPlace ? { id: toPlace.id, name: toPlace.name } : null} />
          <label className={labelClass}>Date
            <input name="date" type="date" defaultValue={date} required className={`mt-1 ${fieldClass}`} />
          </label>
          <label className={labelClass}>Time (optional)
            <input name="time" type="time" defaultValue={sp.time ?? ''} className={`mt-1 ${fieldClass}`} />
          </label>
          {isWoman && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="women" defaultChecked={sp.women === 'on'} /> Women drivers only</label>
          )}
          {membership && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="company" defaultChecked={sp.company === 'on'} /> Company trips only</label>
          )}
          <Button type="submit" full>Search</Button>
        </form>
      </Card>
      {outcome && !outcome.ok && <p role="alert" className="mt-4 text-danger">{outcome.message}</p>}
      {outcome?.ok && outcome.results.length === 0 && (
        <div className="mt-6"><EmptyState title="No rides found">Try another date or time.</EmptyState></div>
      )}
      {outcome?.ok && (
        <ul className="mt-6 space-y-3">
          {outcome.results.map((r) => (
            <li key={r.instanceId}><ResultCard r={r} /></li>
          ))}
        </ul>
      )}
    </main>
  );
}
