import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { Button, Card, Chip, EmptyState, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { createCompanyAction } from '@/features/companies/admin-actions';
import { companyMessageForCode } from '@/features/companies/messages';

export const dynamic = 'force-dynamic';

export default async function AdminCompaniesPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  await requireAdmin();
  const error = companyMessageForCode((await searchParams).e);
  const { data } = await createAdminSupabase()
    .from('companies')
    .select('id, name, billing_mode, monthly_fee_kobo, status')
    .order('created_at', { ascending: false })
    .limit(100);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Companies" />
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      {(data ?? []).length === 0 ? <EmptyState title="No companies yet." /> : (
        <ul className="space-y-2">
          {(data ?? []).map((c) => (
            <li key={c.id}>
              <Link href={`/admin/companies/${c.id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-white p-4">
                <span className="min-w-0">
                  <span className="block break-words font-semibold">{c.name}</span>
                  <span className="text-sm text-muted">{c.billing_mode} · {formatNaira(c.monthly_fee_kobo)}/month</span>
                </span>
                <Chip tone={c.status === 'active' ? 'brand' : 'accent'}>{c.status}</Chip>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Card>
        <h2 className="mb-3 font-semibold">New company</h2>
        <form action={createCompanyAction} className="space-y-3">
          <div>
            <label htmlFor="name" className={labelClass}>Company name</label>
            <input id="name" name="name" required maxLength={100} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="domains" className={labelClass}>Work email domains (comma-separated)</label>
            <input id="domains" name="domains" placeholder="acme.ng, acme.com" className={fieldClass} />
          </div>
          <div>
            <label htmlFor="billingMode" className={labelClass}>Billing mode</label>
            <select id="billingMode" name="billingMode" className={fieldClass} defaultValue="invoice">
              <option value="invoice">Monthly invoice</option>
              <option value="prepaid">Prepaid balance</option>
            </select>
          </div>
          <div>
            <label htmlFor="fee" className={labelClass}>Monthly fee (₦)</label>
            <input id="fee" name="fee" required inputMode="decimal" defaultValue="0" className={fieldClass} />
          </div>
          <Button type="submit">Create company</Button>
        </form>
      </Card>
    </main>
  );
}
