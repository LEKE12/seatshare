import { requireCompanyAdmin } from '@/features/companies/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Avatar, Button, Card, Chip, EmptyState, PageHeader } from '@/components/ui';
import { listStaff } from '@/features/companies/members';
import { companyMessageForCode } from '@/features/companies/messages';
import { removeMemberAction } from '@/features/companies/actions';
import { lagosDateLabel } from '@/lib/time/lagos';

export const dynamic = 'force-dynamic';

export default async function CompanyStaffPage({ searchParams }: { searchParams: Promise<{ e?: string; done?: string }> }) {
  const { userId, companyId } = await requireCompanyAdmin();
  const sp = await searchParams;
  const staff = await listStaff(createAdminSupabase(), companyId);
  const active = staff.filter((s) => s.status === 'active');
  const removed = staff.filter((s) => s.status === 'removed');
  const done = companyMessageForCode(sp.done);
  const error = companyMessageForCode(sp.e);
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Staff">{active.length} active</PageHeader>
      {done && <p role="status" className="text-sm font-medium text-brand">{done}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      {active.length === 0 ? <EmptyState title="No staff yet.">Share your invite code or send invites.</EmptyState> : (
        <ul className="space-y-2">
          {active.map((s) => (
            <Card as="li" key={s.userId}>
              <div className="flex items-center gap-3">
                <Avatar name={s.name} />
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold">{s.name}</p>
                  <p className="text-sm text-muted">Joined {lagosDateLabel(s.joinedAt)}</p>
                </div>
                {s.role === 'admin' ? (
                  <Chip tone="brand">Admin</Chip>
                ) : s.userId !== userId ? (
                  <form action={removeMemberAction}>
                    <input type="hidden" name="user" value={s.userId} />
                    <Button type="submit" variant="danger" className="!px-3 !py-1.5 !text-sm" aria-label={`Remove ${s.name}`}>Remove</Button>
                  </form>
                ) : null}
              </div>
            </Card>
          ))}
        </ul>
      )}
      {removed.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold text-muted">Removed</h2>
          <ul className="space-y-1 text-sm text-muted">
            {removed.map((s) => <li key={s.userId} className="break-words">{s.name}</li>)}
          </ul>
        </section>
      )}
    </main>
  );
}
