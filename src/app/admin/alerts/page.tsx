import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { displayName } from '@/features/chat/chat';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { Button, Card, Chip, EmptyState, PageHeader, fieldClass } from '@/components/ui';
import { resolveAlertAction } from '@/features/safety/actions';

export const dynamic = 'force-dynamic';

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ e?: string; resolved?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = createAdminSupabase();
  const { data } = await db
    .from('emergency_alerts')
    .select('id, user_id, instance_id, lat, lng, created_at, status, note, resolved_at')
    .order('status', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(200);
  const rows = data ?? []; // 'open' sorts before 'resolved'
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const { data: profiles } = ids.length ? await db.from('profiles').select('id, first_name, last_name, phone').in('id', ids) : { data: [] };
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Emergency alerts" />
      {sp.e && <p role="alert" className="text-sm font-medium text-danger">That alert could not be resolved. Add a note and try again.</p>}
      {sp.resolved && <p role="status" className="text-sm font-medium text-brand">Resolved.</p>}
      {rows.length === 0 ? <EmptyState title="No alerts." /> : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const p = (profiles ?? []).find((x) => x.id === r.user_id);
            return (
              <Card as="li" key={r.id} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={r.status === 'open' ? 'danger' : 'muted'}>{r.status}</Chip>
                  <span className="break-words font-semibold">{displayName(p)} · {p?.phone}</span>
                </div>
                <p className="text-sm text-muted">{lagosDate(new Date(r.created_at))} {lagosTime(new Date(r.created_at))}
                  {r.lat != null && r.lng != null && <> · <a className="font-semibold text-brand underline" href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}>Map</a></>}</p>
                {r.status === 'open' ? (
                  <form action={resolveAlertAction} className="flex gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <label className="sr-only" htmlFor={`note-${r.id}`}>Note</label>
                    <input id={`note-${r.id}`} name="note" required minLength={3} maxLength={500} placeholder="What was done" className={`${fieldClass} min-w-0 flex-1`} />
                    <Button type="submit" variant="outline">Resolve</Button>
                  </form>
                ) : <p className="break-words text-sm">Note: {r.note}</p>}
              </Card>
            );
          })}
        </ul>
      )}
    </main>
  );
}
