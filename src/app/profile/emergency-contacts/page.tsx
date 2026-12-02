import Link from 'next/link';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { addContactAction, removeContactAction } from '@/features/safety/actions';

export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  max: 'You can save up to 3 contacts.',
  bad: 'Enter a name and a valid Nigerian phone number.',
};

export default async function EmergencyContactsPage({ searchParams }: { searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { userId } = await requireUser();
  const sp = await searchParams;
  const { data } = await createAdminSupabase()
    .from('emergency_contacts').select('id, name, phone').eq('user_id', userId).order('created_at');
  const contacts = data ?? [];
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href="/profile" className="text-sm underline">Profile</Link>
      <h1 className="mt-2 text-2xl font-semibold">Emergency contacts</h1>
      <p className="text-sm text-gray-700">If you press the emergency button, we text these people your live trip link.</p>
      {sp.e && ERRORS[sp.e] && <p role="alert" className="mt-2 text-sm text-red-700">{ERRORS[sp.e]}</p>}
      {sp.saved && <p role="status" className="mt-2 text-sm">Saved.</p>}
      <ul className="mt-4 space-y-2">
        {contacts.map((c) => (
          <li key={c.id} className="flex items-center justify-between rounded border p-2">
            <span>{c.name} · {c.phone}</span>
            <form action={removeContactAction}>
              <input type="hidden" name="id" value={c.id} />
              <button type="submit" className="text-sm underline">Remove</button>
            </form>
          </li>
        ))}
        {contacts.length === 0 && <li className="text-gray-600">No contacts yet.</li>}
      </ul>
      {contacts.length < 3 && (
        <form action={addContactAction} className="mt-4 space-y-2">
          <label className="block text-sm">Name<input name="name" required maxLength={80} className="mt-1 w-full rounded border p-2" /></label>
          <label className="block text-sm">Phone<input name="phone" required inputMode="tel" className="mt-1 w-full rounded border p-2" /></label>
          <button type="submit" className="rounded bg-black px-4 py-2 text-white">Add contact</button>
        </form>
      )}
    </main>
  );
}
