import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { displayName } from '@/features/chat/chat';
import { Button, Card, Chip, PageHeader } from '@/components/ui';
import { retryGivenUpAction, retryPayoutAction } from '@/features/settlement/actions';
import { listNeedsAttention } from '@/features/settlement/needs-attention';

export const dynamic = 'force-dynamic';

const ACCOUNTS = [
  'paystack_cash', 'driver_payable', 'driver_available', 'transfers_in_transit', 'platform_fees', 'refund_payable',
  'company_prepaid', 'company_receivable',
] as const;
/** Asset accounts grow by debit (cash held, money companies owe); every other account is a liability that grows by credit. */
const ASSETS: ReadonlySet<string> = new Set(['paystack_cash', 'company_receivable']);

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ e?: string; retried?: string; requeued?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = createAdminSupabase();
  type Row = { account: string; debit_kobo: number; credit_kobo: number };
  let data;
  try {
    data = await load(db);
  } catch (err) {
    console.error('money page load failed:', err);
    return (
      <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
        <PageHeader title="Money" />
        <p role="alert" className="text-sm font-medium text-danger">Couldn&apos;t load money data. Try again.</p>
      </main>
    );
  }
  const { totals, payouts, refunds, owedList, owedSummary, profiles, latest, attention, now } = data;
  const debit = new Map<string, number>(totals.map((r: Row) => [r.account, Number(r.debit_kobo)]));
  const credit = new Map<string, number>(totals.map((r: Row) => [r.account, Number(r.credit_kobo)]));
  const totalDebit = [...debit.values()].reduce((a, b) => a + b, 0);
  const totalCredit = [...credit.values()].reduce((a, b) => a + b, 0);
  const balanced = totalDebit === totalCredit;
  const age = (iso: string) => {
    const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  };
  const when = (iso: string) => `${lagosDate(new Date(iso))} ${lagosTime(new Date(iso))}`;

  const owedTotal = Number(owedSummary.total_kobo);
  const stat = 'text-xl font-bold';
  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-4">
      <PageHeader title="Money" />
      {sp.e === '2' && <p role="alert" className="text-sm font-medium text-danger">That could not be retried. It may already be retrying, or another one for the same payment or driver is in progress.</p>}
      {sp.e && sp.e !== '2' && <p role="alert" className="text-sm font-medium text-danger">That payout could not be retried.</p>}
      {sp.retried && <p role="status" className="text-sm font-medium text-brand">Payout sent.</p>}
      {sp.requeued && <p role="status" className="text-sm font-medium text-brand">{sp.requeued === 'payout' ? 'Payout' : 'Refund'} queued. The next jobs run checks with Paystack first, then retries it.</p>}

      <section className="grid grid-cols-2 gap-3">
        <Card>
          <p className="text-xs text-muted">Platform fees</p>
          <p className={stat}>{formatNaira((credit.get('platform_fees') ?? 0) - (debit.get('platform_fees') ?? 0))}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Owed to drivers</p>
          <p className={stat}>{formatNaira((credit.get('driver_payable') ?? 0) - (debit.get('driver_payable') ?? 0) + (credit.get('driver_available') ?? 0) - (debit.get('driver_available') ?? 0))}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Refunds owed</p>
          <p className={stat}>{formatNaira(owedTotal)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Pending / failed payouts</p>
          <p className={stat}>{payouts.length >= 100 ? '100+' : payouts.length}</p>
        </Card>
      </section>

      {attention.length > 0 && (
        <section aria-labelledby="attention-heading">
          <h2 id="attention-heading" className="text-lg font-semibold">Needs attention</h2>
          <p className="mt-1 text-sm text-muted">
            Check each one with the payment provider before acting:
            a refund is still owed to the passenger; a payout&apos;s money is still in transit; a bouncing payout&apos;s
            money is back in the driver&apos;s balance. Retry on a stopped refund or payout clears its attempts; the
            next jobs run asks Paystack first and only re-sends if Paystack has no record of it.
          </p>
          <ul className="mt-2 space-y-2">
            {attention.map((a) => (
              <Card as="li" key={`${a.kind}-${a.id}`} className="flex items-start justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">
                  <span className="mr-2"><Chip tone="accent">{a.kind === 'refund' ? 'Refund' : 'Payout'}</Chip></span>
                  {a.kind === 'refund' ? 'Passenger' : 'Driver'} {a.name} · {when(a.createdAt)}
                  {a.kind === 'payout_bounce' && (
                    <span className="block font-medium">Payout keeps bouncing — check bank details ({a.attempts} reversals in 7 days)</span>
                  )}
                  {a.kind !== 'payout_bounce' && (
                    <span className="block font-medium">
                      {a.waiting ? 'Waiting on Paystack for 2+ days' : `Automatic retries stopped after ${a.attempts} attempts`}
                    </span>
                  )}
                  <span className="block text-muted">
                    Ref {a.reference}{a.paymentReference && ` · payment ${a.paymentReference}`}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-2">
                  <span className="font-semibold">{formatNaira(a.amountKobo)}</span>
                  {(a.kind === 'refund' || a.kind === 'payout') && !a.waiting && (
                    <form action={retryGivenUpAction}>
                      <input type="hidden" name="kind" value={a.kind} />
                      <input type="hidden" name="id" value={a.id} />
                      <Button type="submit" variant="outline" className="!px-3 !py-2">Retry</Button>
                    </form>
                  )}
                  {a.kind === 'payout_bounce' && a.driverId && (
                    <form action={retryPayoutAction}>
                      <input type="hidden" name="driver" value={a.driverId} />
                      <Button type="submit" variant="outline" className="!px-3 !py-2">Retry</Button>
                    </form>
                  )}
                </span>
              </Card>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="text-lg font-semibold">Ledger</h2>
        {balanced
          ? <p role="status" className="mt-1 font-semibold text-brand">Balanced ✓ ({formatNaira(totalDebit)} debits = {formatNaira(totalCredit)} credits)</p>
          : <p role="alert" className="mt-1 font-semibold text-danger">Mismatch: debits {formatNaira(totalDebit)} vs credits {formatNaira(totalCredit)} (difference {formatNaira(totalDebit - totalCredit)})</p>}
        <div className="mt-2 space-y-2 md:hidden">
          {ACCOUNTS.map((a) => {
            const d = debit.get(a) ?? 0;
            const c = credit.get(a) ?? 0;
            const balance = ASSETS.has(a) ? d - c : c - d;
            return (
              <Card key={a} className="text-sm">
                <p className="break-words font-semibold">{a}</p>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-muted">Debits</dt><dd className="text-right">{formatNaira(d)}</dd>
                  <dt className="text-muted">Credits</dt><dd className="text-right">{formatNaira(c)}</dd>
                  <dt className="text-muted">Balance</dt><dd className="text-right font-semibold">{formatNaira(balance)}</dd>
                </dl>
              </Card>
            );
          })}
        </div>
        <Card className="mt-2 hidden !p-0 md:block">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted"><th className="p-3 font-medium">Account</th><th className="p-3 text-right font-medium">Debits</th><th className="p-3 text-right font-medium">Credits</th><th className="p-3 text-right font-medium">Balance</th></tr></thead>
            <tbody>
              {ACCOUNTS.map((a) => {
                const d = debit.get(a) ?? 0;
                const c = credit.get(a) ?? 0;
                // paystack_cash grows by debit; every other account is a liability that grows by credit.
                const balance = ASSETS.has(a) ? d - c : c - d;
                return <tr key={a} className="border-t border-line"><td className="p-3">{a}</td><td className="p-3 text-right">{formatNaira(d)}</td><td className="p-3 text-right">{formatNaira(c)}</td><td className="p-3 text-right font-semibold">{formatNaira(balance)}</td></tr>;
              })}
            </tbody>
          </table>
        </Card>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Pending, failed and reversed payouts</h2>
        {payouts.length === 0 ? <p className="mt-1 text-sm text-muted">None.</p> : (
          <ul className="mt-2 space-y-2">
            {payouts.map((p) => (
              <Card as="li" key={p.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0">
                  <span className="mr-2"><Chip tone={p.status === 'pending' ? 'accent' : 'muted'}>{p.status}</Chip></span>
                  {displayName(profiles.find((x) => x.id === p.driver_id))} · {formatNaira(Number(p.amount_kobo))} · {when(p.created_at)}{p.status === 'pending' && ` · pending for ${age(p.created_at)}`}
                  {p.failure_reason && <span className="block text-danger">{p.failure_reason}</span>}
                </span>
                {p.status === 'failed' && latest.get(p.driver_id) === p.id && (
                  <form action={retryPayoutAction}>
                    <input type="hidden" name="driver" value={p.driver_id} />
                    <Button type="submit" variant="outline" className="!px-3 !py-2">Retry</Button>
                  </form>
                )}
              </Card>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold">Refunds owed</h2>
        {Number(owedSummary.payments_owed) === 0 ? <p className="mt-1 text-sm text-muted">Nothing owed.</p> : (
          <>
          <p className="mt-1 text-sm font-semibold">{formatNaira(owedTotal)} owed across {Number(owedSummary.payments_owed)} payments{owedList.length < Number(owedSummary.payments_owed) && ` (showing ${owedList.length} of ${Number(owedSummary.payments_owed)})`}</p>
          <ul className="mt-2 space-y-2">
            {owedList.map((o) => <Card as="li" key={o.payment_id} className="flex justify-between gap-2 text-sm"><span>Payment {o.payment_id.slice(0, 8)}</span><span className="font-semibold">{formatNaira(Number(o.owed_kobo))}</span></Card>)}
          </ul>
          </>
        )}
        {refunds.length > 0 && (
          <>
            <h3 className="mt-3 text-sm font-semibold">Pending or failed refunds</h3>
            <ul className="mt-1 space-y-2">
              {refunds.map((r) => <Card as="li" key={r.id} className="flex justify-between gap-2 text-sm"><span className="min-w-0 break-words">Payment {r.payment_id.slice(0, 8)} · {r.status} · {when(r.created_at)}{r.status === 'pending' && ` · pending for ${age(r.created_at)}`}</span><span className="font-semibold">{formatNaira(Number(r.amount_kobo))}</span></Card>)}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}

async function load(db: ReturnType<typeof createAdminSupabase>) {
  const ok = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return (r.data ?? []) as T;
  };
  const [totals, payouts, refunds, owedList, owedSummary, attention] = await Promise.all([
    db.rpc('ledger_totals').then(ok),
    db.from('payouts').select('id, driver_id, amount_kobo, status, failure_reason, created_at').in('status', ['pending', 'failed', 'reversed']).order('created_at', { ascending: false }).limit(100).then(ok),
    db.from('refunds').select('id, payment_id, amount_kobo, status, created_at').in('status', ['pending', 'failed']).order('created_at', { ascending: false }).limit(100).then(ok),
    db.rpc('refunds_owed').then(ok),
    db.rpc('refunds_owed_summary').then(ok),
    listNeedsAttention(db),
  ]);
  const driverIds = [...new Set(payouts.map((p) => p.driver_id as string))];
  const profiles = driverIds.length ? ok(await db.from('profiles').select('id, first_name, last_name').in('id', driverIds)) : [];
  // Latest payout per driver in one query (newest first); a failed payout is retryable only while it is the latest.
  const latest = new Map<string, string>();
  if (driverIds.length) {
    const all = ok(await db.from('payouts').select('id, driver_id').in('driver_id', driverIds).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000));
    for (const p of all) if (!latest.has(p.driver_id as string)) latest.set(p.driver_id as string, p.id as string);
  }
  return { totals, payouts, refunds, owedList, owedSummary: owedSummary[0] ?? { payments_owed: 0, total_kobo: 0 }, profiles, latest, attention, now: Date.now() };
}
