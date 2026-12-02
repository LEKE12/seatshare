import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { displayName } from '@/features/chat/chat';
import { retryPayoutAction } from '@/features/settlement/actions';

export const dynamic = 'force-dynamic';

const ACCOUNTS = ['paystack_cash', 'driver_payable', 'driver_available', 'transfers_in_transit', 'platform_fees', 'refund_payable'] as const;

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ e?: string; retried?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = createAdminSupabase();
  // One page of 1000 rows at a time: the ledger is append-only and totals must cover all of it.
  const debit = new Map<string, number>();
  const credit = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('ledger_entries').select('account, debit_kobo, credit_kobo').order('created_at').order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      debit.set(r.account, (debit.get(r.account) ?? 0) + Number(r.debit_kobo));
      credit.set(r.account, (credit.get(r.account) ?? 0) + Number(r.credit_kobo));
    }
    if (!data || data.length < 1000) break;
  }
  const totalDebit = [...debit.values()].reduce((a, b) => a + b, 0);
  const totalCredit = [...credit.values()].reduce((a, b) => a + b, 0);
  const balanced = totalDebit === totalCredit;

  const [{ data: payouts }, { data: refunds }, { data: owedRows }] = await Promise.all([
    db.from('payouts').select('id, driver_id, amount_kobo, status, failure_reason, created_at').in('status', ['pending', 'failed']).order('created_at', { ascending: false }).limit(100),
    db.from('refunds').select('id, payment_id, amount_kobo, status, created_at').in('status', ['pending', 'failed']).order('created_at', { ascending: false }).limit(100),
    db.from('ledger_entries').select('payment_id, credit_kobo, debit_kobo').eq('account', 'refund_payable').not('payment_id', 'is', null),
  ]);
  const owed = new Map<string, number>();
  for (const r of owedRows ?? []) owed.set(r.payment_id as string, (owed.get(r.payment_id as string) ?? 0) + Number(r.credit_kobo) - Number(r.debit_kobo));
  const owedList = [...owed.entries()].filter(([, v]) => v > 0);
  const driverIds = [...new Set((payouts ?? []).map((p) => p.driver_id))];
  const { data: profiles } = driverIds.length ? await db.from('profiles').select('id, first_name, last_name').in('id', driverIds) : { data: [] };
  // A failed payout can be retried only while it is the driver's latest one.
  const latest = new Map<string, string>();
  for (const id of driverIds) {
    const { data } = await db.from('payouts').select('id').eq('driver_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
    if (data) latest.set(id, data.id);
  }
  const when = (iso: string) => `${lagosDate(new Date(iso))} ${lagosTime(new Date(iso))}`;

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-4">
      <h1 className="text-2xl font-semibold">Money</h1>
      {sp.e && <p role="alert" className="text-sm text-red-700">That payout could not be retried.</p>}
      {sp.retried && <p role="status" className="text-sm">Payout sent.</p>}

      <section>
        <h2 className="text-lg font-medium">Ledger</h2>
        {balanced
          ? <p role="status" className="mt-1 font-medium text-green-700">Balanced ✓ ({formatNaira(totalDebit)} debits = {formatNaira(totalCredit)} credits)</p>
          : <p role="alert" className="mt-1 font-medium text-red-700">Mismatch: debits {formatNaira(totalDebit)} vs credits {formatNaira(totalCredit)} (difference {formatNaira(totalDebit - totalCredit)})</p>}
        <table className="mt-2 w-full text-sm">
          <thead><tr className="text-left"><th>Account</th><th className="text-right">Debits</th><th className="text-right">Credits</th><th className="text-right">Balance</th></tr></thead>
          <tbody>
            {ACCOUNTS.map((a) => {
              const d = debit.get(a) ?? 0;
              const c = credit.get(a) ?? 0;
              // paystack_cash grows by debit; every other account is a liability that grows by credit.
              const balance = a === 'paystack_cash' ? d - c : c - d;
              return <tr key={a} className="border-t"><td>{a}</td><td className="text-right">{formatNaira(d)}</td><td className="text-right">{formatNaira(c)}</td><td className="text-right font-medium">{formatNaira(balance)}</td></tr>;
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="text-lg font-medium">Pending and failed payouts</h2>
        {(payouts ?? []).length === 0 ? <p className="mt-1 text-sm">None.</p> : (
          <ul className="mt-2 divide-y rounded border">
            {(payouts ?? []).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                <span>
                  {displayName((profiles ?? []).find((x) => x.id === p.driver_id))} · {formatNaira(Number(p.amount_kobo))} · {p.status} · {when(p.created_at)}
                  {p.failure_reason && <span className="block text-red-700">{p.failure_reason}</span>}
                </span>
                {p.status === 'failed' && latest.get(p.driver_id) === p.id && (
                  <form action={retryPayoutAction}>
                    <input type="hidden" name="driver" value={p.driver_id} />
                    <button type="submit" className="rounded border px-3 py-1">Retry</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-lg font-medium">Refunds owed</h2>
        {owedList.length === 0 ? <p className="mt-1 text-sm">Nothing owed.</p> : (
          <ul className="mt-2 divide-y rounded border">
            {owedList.map(([id, v]) => <li key={id} className="flex justify-between p-3 text-sm"><span>Payment {id.slice(0, 8)}</span><span>{formatNaira(v)}</span></li>)}
          </ul>
        )}
        {(refunds ?? []).length > 0 && (
          <>
            <h3 className="mt-3 text-sm font-medium">Pending or failed refunds</h3>
            <ul className="mt-1 divide-y rounded border">
              {(refunds ?? []).map((r) => <li key={r.id} className="flex justify-between p-3 text-sm"><span>Payment {r.payment_id.slice(0, 8)} · {r.status} · {when(r.created_at)}</span><span>{formatNaira(Number(r.amount_kobo))}</span></li>)}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}
