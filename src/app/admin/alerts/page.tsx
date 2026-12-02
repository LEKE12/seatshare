import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { displayName } from '@/features/chat/chat';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { resolveAlertAction } from '@/features/safety/actions';

export const dynamic = 'force-dynamic';

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ e?: string; resolved?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = createAdminSupabase();
  const { data } = await db
    .from('emergency_alerts')
    .select('id, user_id, instance_id, lat, lng, created_at, status, note, resolved_at')
    .order('created_at', { ascending: false })
    .limit(200);
  const rows = [...(data ?? [])].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open'));
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const { data: profiles } = ids.length ? await db.from('profiles').select('id, first_name, last_name, phone').in('id', ids) : { data: [] };
  return (
    <main className="mx-auto w-full max-w-3xl p-4">
      <h1 className="text-2xl font-semibold">Emergency alerts</h1>
      {sp.e && <p role="alert" className="mt-2 text-sm text-red-700">That alert could not be resolved. Add a note and try again.</p>}
      {sp.resolved && <p role="status" className="mt-2 text-sm">Resolved.</p>}
      {rows.length === 0 ? <p className="mt-4">No alerts.</p> : (
        <ul className="mt-4 divide-y rounded border">
          {rows.map((r) => {
            const p = (profiles ?? []).find((x) => x.id === r.user_id);
            return (
              <li key={r.id} className="space-y-1 p-3">
                <p className="font-medium">{displayName(p)} · {p?.phone} · {r.status}</p>
                <p className="text-sm text-gray-600">{lagosDate(new Date(r.created_at))} {lagosTime(new Date(r.created_at))}
                  {r.lat != null && r.lng != null && <> · <a className="underline" href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}>Map</a></>}</p>
                {r.status === 'open' ? (
                  <form action={resolveAlertAction} className="flex gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <label className="sr-only" htmlFor={`note-${r.id}`}>Note</label>
                    <input id={`note-${r.id}`} name="note" required minLength={3} maxLength={500} placeholder="What was done" className="flex-1 rounded border p-2" />
                    <button type="submit" className="rounded border px-3 py-2">Resolve</button>
                  </form>
                ) : <p className="text-sm text-gray-700">Note: {r.note}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
