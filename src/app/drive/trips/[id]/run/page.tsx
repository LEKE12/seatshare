import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireActiveOrPaused } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getRunView } from '@/features/tripday/queries';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { RunClient } from './run-client';

export const dynamic = 'force-dynamic';

export default async function RunPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ i?: string }> }) {
  // A paused driver can still finish a trip in progress; starting one is refused by startTripAction.
  const { userId } = await requireActiveOrPaused();
  const { id } = await params;
  const sp = await searchParams;
  const view = await getRunView(createAdminSupabase(), userId, id, sp.i ?? null, new Date());
  if (!view) notFound();
  const { count: contactCount } = await createAdminSupabase()
    .from('emergency_contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href={`/drive/trips/${id}`} className="text-sm underline">Back to trip</Link>
      <h1 className="mt-2 text-2xl font-semibold">{view.stops.map((s) => s.name).join(' → ')}</h1>
      <p className="text-sm text-gray-700">{lagosDate(view.departureAt)} {lagosTime(view.departureAt)}</p>
      <RunClient
        instanceId={view.instanceId}
        status={view.status}
        stops={view.stops.map((s) => ({ position: s.position, name: s.name }))}
        arrivals={view.arrivals}
        noShowWaitMinutes={view.noShowWaitMinutes}
        passengers={view.passengers}
        contactCount={contactCount ?? 0}
      />
    </main>
  );
}
