import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Button, Chip, EmptyState, PageHeader, fieldClass } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireAdmin();
  const q = (await searchParams).q?.trim().replace(/[%,()]/g, '') ?? '';
  let query = createAdminSupabase().from('profiles').select('id, first_name, last_name, status').order('created_at', { ascending: false }).limit(50);
  if (q) query = query.or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%`);
  const { data } = await query;
  const tone = (st: string) => (st === 'active' ? 'brand' : 'danger') as 'brand' | 'danger';
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Users" />
      <form className="flex gap-2">
        <label className="sr-only" htmlFor="q">Name</label>
        <input id="q" name="q" defaultValue={q} placeholder="Search by name" className={`${fieldClass} min-w-0 flex-1`} />
        <Button type="submit" variant="outline">Search</Button>
      </form>
      {(data ?? []).length === 0 ? <EmptyState title="No users found." /> : (
        <ul className="space-y-2">
          {(data ?? []).map((u) => (
            <li key={u.id}>
              <Link href={`/admin/users/${u.id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-white p-4">
                <span className="min-w-0 break-words font-semibold">{[u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unnamed'}</span>
                <Chip tone={tone(u.status)}>{u.status}</Chip>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
