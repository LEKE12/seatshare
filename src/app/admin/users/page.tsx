import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireAdmin();
  const q = (await searchParams).q?.trim().replace(/[%,()]/g, '') ?? '';
  let query = createAdminSupabase().from('profiles').select('id, first_name, last_name, status').order('created_at', { ascending: false }).limit(50);
  if (q) query = query.or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%`);
  const { data } = await query;
  return (
    <main className="mx-auto w-full max-w-3xl p-4">
      <h1 className="text-2xl font-semibold">Users</h1>
      <form className="mt-3 flex gap-2">
        <label className="sr-only" htmlFor="q">Name</label>
        <input id="q" name="q" defaultValue={q} placeholder="Search by name" className="flex-1 rounded border p-2" />
        <button type="submit" className="rounded border px-3 py-2">Search</button>
      </form>
      {(data ?? []).length === 0 ? <p className="mt-4">No users found.</p> : (
        <ul className="mt-4 divide-y rounded border">
          {(data ?? []).map((u) => (
            <li key={u.id}>
              <Link href={`/admin/users/${u.id}`} className="flex justify-between p-3 hover:bg-gray-50">
                <span className="font-medium">{[u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unnamed'}</span>
                <span className="text-sm text-gray-600">{u.status}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
