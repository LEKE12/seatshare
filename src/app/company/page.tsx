import Link from 'next/link';
import { requireCompanyAdmin } from '@/features/companies/guards';
import { getMembership } from '@/features/companies/queries';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { Button, Card, Chip, PageHeader } from '@/components/ui';
import { companyMessageForCode } from '@/features/companies/messages';
import { rotateInviteCodeAction, setInviteCodeEnabledAction } from '@/features/companies/actions';

export const dynamic = 'force-dynamic';

export default async function CompanyPage({ searchParams }: { searchParams: Promise<{ e?: string; done?: string }> }) {
  const { userId, companyId } = await requireCompanyAdmin();
  const sp = await searchParams;
  const db = createAdminSupabase();
  const [membership, { data: c }, { count: staff }, { count: pending }, { count: openInvoices }, { data: available }] = await Promise.all([
    getMembership(db, userId),
    db.from('companies').select('invite_code, invite_code_enabled, email_domains, billing_mode').eq('id', companyId).single(),
    db.from('company_members').select('user_id', { count: 'exact', head: true }).eq('company_id', companyId).eq('status', 'active'),
    db.from('company_invites').select('token_hash', { count: 'exact', head: true })
      .eq('company_id', companyId).is('accepted_at', null).gt('expires_at', new Date().toISOString()),
    db.from('company_invoices').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('status', 'open'),
    db.rpc('company_prepaid_available', { p_company: companyId }),
  ]);
  const done = companyMessageForCode(sp.done);
  const error = companyMessageForCode(sp.e);
  const on = c?.invite_code_enabled ?? false;
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title={membership?.companyName ?? 'Company'}>Company portal</PageHeader>
      {done && <p role="status" className="text-sm font-medium text-brand">{done}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <Card className="divide-y divide-line !p-0">
        <Link href="/company/staff" className="flex items-center justify-between gap-3 px-4 py-3.5 text-[15px] font-semibold">
          <span>Staff</span>
          <span className="flex items-center gap-2"><Chip tone="brand">{staff ?? 0} active</Chip><span aria-hidden="true" className="text-muted">›</span></span>
        </Link>
        <Link href="/company/invites" className="flex items-center justify-between gap-3 px-4 py-3.5 text-[15px] font-semibold">
          <span>Invites</span>
          <span className="flex items-center gap-2"><Chip tone="muted">{pending ?? 0} pending</Chip><span aria-hidden="true" className="text-muted">›</span></span>
        </Link>
        <Link href="/company/billing" className="flex items-center justify-between gap-3 px-4 py-3.5 text-[15px] font-semibold">
          <span>Billing</span>
          <span className="flex items-center gap-2">
            {c?.billing_mode === 'prepaid'
              ? <Chip tone="brand">{formatNaira(Math.max(0, Number(available ?? 0)))} balance</Chip>
              : <Chip tone={(openInvoices ?? 0) > 0 ? 'accent' : 'muted'}>{openInvoices ?? 0} to pay</Chip>}
            <span aria-hidden="true" className="text-muted">›</span>
          </span>
        </Link>
      </Card>
      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Invite code</h2>
          <Chip tone={on ? 'brand' : 'muted'}>{on ? 'On' : 'Off'}</Chip>
        </div>
        <p className="mt-2 break-all font-mono text-2xl font-bold tracking-widest">{c?.invite_code}</p>
        <p className="mt-1 text-sm text-muted">Staff enter this code on the Join page. Share it only with your colleagues.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <form action={rotateInviteCodeAction}>
            <Button type="submit" variant="outline" full>New code</Button>
          </form>
          <form action={setInviteCodeEnabledAction}>
            <input type="hidden" name="enabled" value={on ? 'off' : 'on'} />
            <Button type="submit" variant="outline" full>{on ? 'Turn off' : 'Turn on'}</Button>
          </form>
        </div>
      </Card>
      {(c?.email_domains ?? []).length > 0 && (
        <Card>
          <h2 className="font-semibold">Work email domains</h2>
          <p className="mt-1 break-all text-sm text-muted">{c?.email_domains.join(', ')}</p>
          <p className="mt-1 text-sm text-muted">Staff with one of these addresses can join by email code.</p>
        </Card>
      )}
    </main>
  );
}
