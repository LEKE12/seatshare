import Link from 'next/link';
import { requireCompanyAdmin } from '@/features/companies/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel, monthLabel } from '@/lib/time/lagos';
import { Button, Card, Chip, EmptyState, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { companyMessageForCode } from '@/features/companies/messages';
import { startInvoicePaymentAction, startTopUpAction } from '@/features/companies/actions';
import {
  confirmCompanyPayment, getBillingSummary, invoiceAdjustmentKobo, isCompanyReference, type Invoice,
} from '@/features/companies/billing';
import { getPaymentProvider } from '@/features/booking/payments/get-provider';
import { firstParam, returnReference, type SearchParamValue } from '@/lib/search-params';

export const dynamic = 'force-dynamic';

type SP = { e?: SearchParamValue; done?: SearchParamValue; reference?: SearchParamValue; trxref?: SearchParamValue };

/** The outcome of a checkout the admin just came back from, after an idempotent confirm. Null for anything not theirs. */
async function returnedPayment(db: ReturnType<typeof createAdminSupabase>, companyId: string, reference: string | undefined) {
  if (!reference || !isCompanyReference(reference)) return null;
  const find = () => db.from('company_payments').select('company_id, kind, status, amount_kobo').eq('reference', reference).maybeSingle();
  const { data: before } = await find();
  if (!before || before.company_id !== companyId) return null;
  if (before.status === 'initialized') await confirmCompanyPayment({ db, payments: getPaymentProvider(db) }, reference);
  const { data } = await find();
  return data;
}

function InvoiceCard({ inv, mode }: { inv: Invoice; mode: 'invoice' | 'prepaid' }) {
  const adjust = invoiceAdjustmentKobo(inv, mode);
  return (
    <Card as="li">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold">{monthLabel(inv.month)}</h3>
        {inv.status === 'open' ? <Chip tone="accent">Due {lagosDateLabel(inv.dueAt)}</Chip>
          : <Chip tone={inv.status === 'paid' ? 'brand' : 'muted'}>{inv.status === 'paid' ? 'Paid' : 'Void'}</Chip>}
      </div>
      <dl className="mt-2 space-y-1 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-muted">Monthly fee</dt><dd>{formatNaira(inv.feeKobo)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">{mode === 'prepaid' ? 'Ride subsidy (paid from balance)' : 'Ride subsidy'}</dt><dd>{formatNaira(inv.subsidyKobo)}</dd></div>
        {inv.paidFromPrepaidKobo > 0 && (
          <div className="flex justify-between gap-3"><dt className="text-muted">Fee paid from balance</dt><dd>−{formatNaira(inv.paidFromPrepaidKobo)}</dd></div>
        )}
        {adjust !== 0 && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{adjust > 0 ? 'Other charges not on earlier invoices' : 'Already billed, paid or refunded'}</dt>
            <dd>{adjust > 0 ? formatNaira(adjust) : `−${formatNaira(-adjust)}`}</dd>
          </div>
        )}
        <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
          <dt>Amount due</dt><dd>{formatNaira(inv.amountDueKobo)}</dd>
        </div>
      </dl>
      {inv.status === 'open' && (
        <form action={startInvoicePaymentAction} className="mt-3">
          <input type="hidden" name="invoice" value={inv.id} />
          <Button type="submit" full>Pay {formatNaira(inv.amountDueKobo)}</Button>
        </form>
      )}
    </Card>
  );
}

export default async function CompanyBillingPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { companyId } = await requireCompanyAdmin();
  const sp = await searchParams;
  const db = createAdminSupabase();
  const reference = returnReference(sp);
  const returned = await returnedPayment(db, companyId, reference);
  const b = await getBillingSummary(db, companyId, new Date());
  const done = companyMessageForCode(firstParam(sp.done));
  const error = companyMessageForCode(firstParam(sp.e));
  const held = b.prepaidKobo - b.availableKobo;
  const unbilled = b.owedKobo - b.invoices.filter((i) => i.status === 'open').reduce((a, i) => a + i.amountDueKobo, 0);
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Billing">
        {b.billingMode === 'prepaid' ? 'Prepaid' : 'Invoiced monthly'} · {formatNaira(b.feeKobo)} monthly fee
      </PageHeader>
      {done && <p role="status" className="text-sm font-medium text-brand">{done}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      {returned && (
        <Card>
          {returned.status === 'success' && (
            <p role="status" className="flex flex-wrap items-center gap-2 font-semibold">
              <Chip tone="brand">Paid</Chip>
              {returned.kind === 'topup' ? `${formatNaira(Number(returned.amount_kobo))} added to your ride balance.` : 'Invoice paid. Thank you.'}
            </p>
          )}
          {returned.status === 'initialized' && (
            <p>
              Waiting for payment confirmation…{' '}
              <Link href={`/company/billing?reference=${encodeURIComponent(reference ?? '')}`} className="font-semibold text-brand underline">Refresh</Link>
            </p>
          )}
          {returned.status === 'failed' && <p role="alert" className="text-danger">Payment failed — no money was taken.</p>}
        </Card>
      )}

      {b.billingMode === 'prepaid' ? (
        <Card>
          <h2 className="text-sm font-semibold text-muted">Ride balance</h2>
          <p className="mt-1 text-3xl font-bold tracking-tight">{formatNaira(Math.max(0, b.availableKobo))}</p>
          {held > 0 && <p className="mt-1 text-sm text-muted">{formatNaira(held)} more is held for rides already booked.</p>}
          {unbilled > 0 && <p className="mt-1 text-sm text-muted">{formatNaira(unbilled)} went over your balance and is billed on your next invoice.</p>}
          <form action={startTopUpAction} className="mt-4 space-y-2">
            <label htmlFor="amount" className={labelClass}>Top-up amount (₦)</label>
            <input id="amount" name="amount" inputMode="decimal" required placeholder="50,000" className={fieldClass} />
            <p className="text-xs text-muted">Minimum ₦10,000. Staff subsidies stop when the balance runs out.</p>
            <Button type="submit" full>Top up</Button>
          </form>
        </Card>
      ) : (
        <Card>
          <h2 className="font-semibold">How you&apos;re billed</h2>
          <p className="mt-1 text-sm text-muted">
            On the 1st of each month you get an invoice for the monthly fee and last month&apos;s ride subsidies. Pay within 14 days.
          </p>
          {b.owedKobo < 0 && (
            <div className="mt-2"><Chip tone="accent">{formatNaira(-b.owedKobo)} credit off your next invoice</Chip></div>
          )}
        </Card>
      )}

      <section>
        <h2 className="mb-2 font-semibold">Invoices</h2>
        {b.invoices.length === 0 ? (
          <EmptyState title="No invoices yet">Your first invoice comes on the 1st of next month.</EmptyState>
        ) : (
          <ul className="space-y-2">{b.invoices.map((inv) => <InvoiceCard key={inv.id} inv={inv} mode={b.billingMode} />)}</ul>
        )}
      </section>

      {b.payments.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Payments</h2>
          <Card className="divide-y divide-line !py-0">
            {b.payments.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>
                  <span className="font-semibold">{p.kind === 'topup' ? 'Top-up' : 'Invoice payment'}</span>
                  {p.paidAt && <span className="block text-xs text-muted">{lagosDateLabel(p.paidAt)}</span>}
                </span>
                <span className="font-semibold">{formatNaira(p.amountKobo)}</span>
              </div>
            ))}
          </Card>
        </section>
      )}
    </main>
  );
}
