import { requireCompanyAdmin } from '@/features/companies/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Button, Card, Chip, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { listInvites } from '@/features/companies/members';
import { MAX_INVITES } from '@/features/companies/invites';
import { companyMessageForCode } from '@/features/companies/messages';
import { inviteStaffAction } from '@/features/companies/actions';
import { lagosDateLabel } from '@/lib/time/lagos';

export const dynamic = 'force-dynamic';

export default async function CompanyInvitesPage({ searchParams }: { searchParams: Promise<{ e?: string; done?: string }> }) {
  const { companyId } = await requireCompanyAdmin();
  const sp = await searchParams;
  const invites = await listInvites(createAdminSupabase(), companyId);
  const now = new Date();
  const done = companyMessageForCode(sp.done);
  const error = companyMessageForCode(sp.e);
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Invites">Each link works once and lasts 14 days.</PageHeader>
      {done && <p role="status" className="text-sm font-medium text-brand">{done}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <Card>
        <form action={inviteStaffAction} className="space-y-3">
          <div>
            <label htmlFor="emails" className={labelClass}>Email addresses (one per line, up to {MAX_INVITES})</label>
            <textarea id="emails" name="emails" required rows={5} placeholder={'ada@company.ng\nbisi@company.ng'} className={fieldClass} />
          </div>
          <Button type="submit" full>Send</Button>
        </form>
      </Card>
      <section>
        <h2 className="mb-2 font-semibold">Sent invites</h2>
        {invites.length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
          <ul className="space-y-2">
            {invites.map((i, n) => {
              const status = i.acceptedAt ? 'Accepted' : i.expiresAt <= now ? 'Expired' : 'Pending';
              return (
                <Card as="li" key={`${i.email}-${n}`}>
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 break-all text-sm font-semibold">{i.email}</p>
                    <Chip tone={status === 'Accepted' ? 'brand' : status === 'Pending' ? 'accent' : 'muted'}>{status}</Chip>
                  </div>
                  <p className="mt-0.5 text-sm text-muted">Sent {lagosDateLabel(i.createdAt)}</p>
                </Card>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
