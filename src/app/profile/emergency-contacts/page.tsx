import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Button, Card, EmptyState, PageHeader, fieldClass, labelClass } from '@/components/ui';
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
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Emergency contacts" back={{ href: '/profile', label: 'Profile' }}>
        If you press the emergency button, we text these people your live trip link.
      </PageHeader>
      {sp.e && ERRORS[sp.e] && <p role="alert" className="text-sm font-medium text-danger">{ERRORS[sp.e]}</p>}
      {sp.saved && <p role="status" className="text-sm font-medium text-brand">Saved.</p>}
      {contacts.length === 0 ? (
        <EmptyState title="No contacts yet." />
      ) : (
        <ul className="space-y-2">
          {contacts.map((c) => (
            <Card as="li" key={c.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{c.name} · {c.phone}</span>
              <form action={removeContactAction}>
                <input type="hidden" name="id" value={c.id} />
                <Button type="submit" variant="danger" className="!px-3 !py-2">Remove</Button>
              </form>
            </Card>
          ))}
        </ul>
      )}
      {contacts.length < 3 && (
        <Card>
          <form action={addContactAction} className="space-y-3">
            <label className={labelClass}>Name<input name="name" required maxLength={80} className={`${fieldClass} mt-1 font-normal`} /></label>
            <label className={labelClass}>Phone<input name="phone" required inputMode="tel" className={`${fieldClass} mt-1 font-normal`} /></label>
            <Button type="submit" full>Add contact</Button>
          </form>
        </Card>
      )}
    </main>
  );
}
