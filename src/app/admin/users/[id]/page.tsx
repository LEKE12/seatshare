import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { reputationLabel } from '@/features/reviews/format';
import { setUserStatusAction } from '@/features/admin/moderation-actions';
import { ADMIN_TARGET } from '@/features/admin/users';

export const dynamic = 'force-dynamic';

const ACTIONS = [['warn', 'Warn'], ['pause', 'Pause'], ['remove', 'Remove'], ['reactivate', 'Reactivate']] as const;

export default async function AdminUserPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; e?: string }> }) {
  const { userId: adminId } = await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = createAdminSupabase();
  const { data: u } = await db.from('profiles').select('id, first_name, last_name, status, verification_status').eq('id', id).maybeSingle();
  if (!u) notFound();
  const [{ data: stats }, { data: reports }, { data: audit }] = await Promise.all([
    db.from('profile_stats').select('rating_avg, trips_count').eq('user_id', id).maybeSingle(),
    db.from('reports').select('id, reason, status, created_at').eq('reported_user_id', id).order('created_at', { ascending: false }).limit(20),
    db.from('admin_audit_log').select('id, action, created_at, details').eq('target_id', id).order('created_at', { ascending: false }).limit(20),
  ]);
  return (
    <main className="mx-auto w-full max-w-3xl p-4">
      <Link href="/admin/users" className="text-sm underline">All users</Link>
      <h1 className="mt-2 text-2xl font-semibold">{[u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unnamed'}</h1>
      <p className="text-gray-700">
        Status: {u.status} · {reputationLabel({ avg: stats?.rating_avg == null ? null : Number(stats.rating_avg), trips: stats?.trips_count ?? 0 })}
      </p>
      {sp.done && <p role="status" className="mt-2 text-sm">Done.</p>}
      {sp.e && <p role="alert" className="mt-2 text-sm text-red-700">{sp.e === '2' ? ADMIN_TARGET : 'That could not be completed.'}</p>}
      {u.id === adminId ? <p className="mt-4 text-sm text-gray-600">You can&apos;t act on your own account.</p> : (
        <form action={setUserStatusAction} className="mt-4 space-y-2">
          <input type="hidden" name="user" value={u.id} />
          <label htmlFor="note" className="font-medium">Note (sent to the user for a warning)</label>
          <textarea id="note" name="note" required minLength={3} maxLength={500} rows={2} className="w-full rounded border p-2" />
          <div className="flex flex-wrap gap-2">
            {ACTIONS.map(([v, l]) => <button key={v} name="action" value={v} className="rounded border px-3 py-2">{l}</button>)}
          </div>
        </form>
      )}
      <h2 className="mt-6 font-medium">Reports about this user</h2>
      {(reports ?? []).length === 0 ? <p className="text-sm text-gray-600">None.</p> : (
        <ul className="mt-1 text-sm">{(reports ?? []).map((r) => <li key={r.id}>{lagosDate(new Date(r.created_at))} · {r.reason.replace(/_/g, ' ')} · {r.status}</li>)}</ul>
      )}
      <h2 className="mt-6 font-medium">Admin history</h2>
      {(audit ?? []).length === 0 ? <p className="text-sm text-gray-600">None.</p> : (
        <ul className="mt-1 text-sm">{(audit ?? []).map((a) => <li key={a.id}>{lagosDate(new Date(a.created_at))} {lagosTime(new Date(a.created_at))} · {a.action}</li>)}</ul>
      )}
    </main>
  );
}
