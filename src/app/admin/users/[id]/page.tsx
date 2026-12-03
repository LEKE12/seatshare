import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { Button, Card, Chip, PageHeader, fieldClass, labelClass } from '@/components/ui';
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
  const variant = { warn: 'outline', pause: 'danger', remove: 'danger', reactivate: 'primary' } as const;
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title={[u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unnamed'} back={{ href: '/admin/users', label: 'All users' }}>
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={u.status === 'active' ? 'brand' : 'danger'}>Status: {u.status}</Chip>
          <span>{reputationLabel({ avg: stats?.rating_avg == null ? null : Number(stats.rating_avg), trips: stats?.trips_count ?? 0 })}</span>
        </span>
      </PageHeader>
      {sp.done && <p role="status" className="text-sm font-medium text-brand">Done.</p>}
      {sp.e && <p role="alert" className="text-sm font-medium text-danger">{sp.e === '2' ? ADMIN_TARGET : 'That could not be completed.'}</p>}
      {u.id === adminId ? <p className="text-sm text-muted">You can&apos;t act on your own account.</p> : (
        <Card>
          <form action={setUserStatusAction} className="space-y-3">
            <input type="hidden" name="user" value={u.id} />
            <label htmlFor="note" className={labelClass}>Note (sent to the user for a warning)</label>
            <textarea id="note" name="note" required minLength={3} maxLength={500} rows={2} className={fieldClass} />
            <div className="flex flex-wrap gap-2">
              {ACTIONS.map(([v, l]) => <Button key={v} type="submit" name="action" value={v} variant={variant[v]}>{l}</Button>)}
            </div>
          </form>
        </Card>
      )}
      <Card as="section">
        <h2 className="font-semibold">Reports about this user</h2>
        {(reports ?? []).length === 0 ? <p className="mt-1 text-sm text-muted">None.</p> : (
          <ul className="mt-1 space-y-1 text-sm">{(reports ?? []).map((r) => <li key={r.id}>{lagosDate(new Date(r.created_at))} · {r.reason.replace(/_/g, ' ')} · {r.status}</li>)}</ul>
        )}
      </Card>
      <Card as="section">
        <h2 className="font-semibold">Admin history</h2>
        {(audit ?? []).length === 0 ? <p className="mt-1 text-sm text-muted">None.</p> : (
          <ul className="mt-1 space-y-1 text-sm">{(audit ?? []).map((a) => <li key={a.id}>{lagosDate(new Date(a.created_at))} {lagosTime(new Date(a.created_at))} · {a.action}</li>)}</ul>
        )}
      </Card>
    </main>
  );
}
