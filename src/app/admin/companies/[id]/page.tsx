import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { Button, Card, Chip, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { setCompanyAdminAction, setSubsidyRuleAction } from '@/features/companies/admin-actions';
import { companyMessageForCode } from '@/features/companies/messages';

export const dynamic = 'force-dynamic';

const naira = (kobo: number | null) => (kobo === null ? '' : String(kobo / 100));

export default async function AdminCompanyPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; e?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = createAdminSupabase();
  const { data: c } = await db.from('companies').select('*').eq('id', id).maybeSingle();
  if (!c) notFound();
  const [{ data: rule }, { data: members }] = await Promise.all([
    db.from('company_subsidy_rules').select('*').eq('company_id', id).maybeSingle(),
    db.from('company_members').select('user_id, role, joined_via, profiles(first_name, last_name)')
      .eq('company_id', id).eq('status', 'active').order('joined_at'),
  ]);
  const done = companyMessageForCode(sp.done);
  const error = companyMessageForCode(sp.e);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title={c.name} back={{ href: '/admin/companies', label: 'All companies' }}>
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={c.status === 'active' ? 'brand' : 'accent'}>{c.status}</Chip>
          <span>{c.billing_mode} · {formatNaira(c.monthly_fee_kobo)}/month</span>
        </span>
      </PageHeader>
      {done && <p role="status" className="text-sm font-medium text-brand">{done}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <Card>
        <h2 className="mb-2 font-semibold">Details</h2>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted">Email domains</dt><dd className="break-all text-right">{c.email_domains.length ? c.email_domains.join(', ') : 'None'}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Invite code</dt><dd className="font-mono">{c.invite_code}{c.invite_code_enabled ? '' : ' (off)'}</dd></div>
        </dl>
      </Card>
      <Card>
        <h2 className="mb-2 font-semibold">Members ({(members ?? []).length})</h2>
        {(members ?? []).length === 0 ? <p className="text-sm text-muted">No members yet.</p> : (
          <ul className="divide-y divide-line">
            {(members ?? []).map((m) => {
              const p = m.profiles as unknown as { first_name: string | null; last_name: string | null } | null;
              return (
                <li key={m.user_id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 break-words">{[p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Unnamed'}</span>
                  <Chip tone={m.role === 'admin' ? 'brand' : 'muted'}>{m.role}</Chip>
                </li>
              );
            })}
          </ul>
        )}
        <form action={setCompanyAdminAction} className="mt-3 space-y-2">
          <input type="hidden" name="company" value={c.id} />
          <label htmlFor="phone" className={labelClass}>Phone number of the new company admin</label>
          <input id="phone" name="phone" type="tel" required placeholder="0803 123 4567" className={fieldClass} />
          <Button type="submit" variant="outline">Make company admin</Button>
        </form>
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold">Subsidy rule</h2>
        <form action={setSubsidyRuleAction} className="space-y-3">
          <input type="hidden" name="company" value={c.id} />
          <div>
            <label htmlFor="kind" className={labelClass}>Kind</label>
            <select id="kind" name="kind" defaultValue={rule?.kind ?? 'none'} className={fieldClass}>
              <option value="none">None</option>
              <option value="fixed">Fixed ₦ per ride</option>
              <option value="percent">Percent of seat price</option>
              <option value="full">Full seat price</option>
            </select>
          </div>
          <div>
            <label htmlFor="amount" className={labelClass}>Fixed amount (₦)</label>
            <input id="amount" name="amount" inputMode="decimal" defaultValue={naira(rule?.amount_kobo ?? null)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="percent" className={labelClass}>Percent (1 to 100)</label>
            <input id="percent" name="percent" inputMode="numeric" defaultValue={rule?.percent ?? ''} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="cap" className={labelClass}>Monthly cap per staff member (₦, optional)</label>
            <input id="cap" name="cap" inputMode="decimal" defaultValue={naira(rule?.monthly_cap_kobo ?? null)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="days" className={labelClass}>Allowed weekdays (1 = Monday to 7 = Sunday, optional)</label>
            <input id="days" name="days" placeholder="1, 2, 3, 4, 5" defaultValue={(rule?.allowed_days ?? []).join(', ')} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="places" className={labelClass}>Allowed place ids (optional)</label>
            <input id="places" name="places" placeholder="yaba, marina" defaultValue={(rule?.allowed_place_ids ?? []).join(', ')} className={fieldClass} />
          </div>
          <Button type="submit">Save rule</Button>
        </form>
      </Card>
    </main>
  );
}
