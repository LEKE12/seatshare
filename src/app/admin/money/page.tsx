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
  type Row = { account: string; debit_kobo: number; credit_kobo: number };
  let data;
  try {
    data = await load(db);
  } catch (err) {
    console.error('money page load failed:', err);
    return (
      <main className="mx-auto w-full max-w-3xl p-4">
        <h1 className="text-2xl font-semibold">Money</h1>
        <p role="alert" className="mt-2 text-red-700">Couldn&apos;t load money data. Try again.</p>
      </main>
    );
  }
  const { totals, payouts, refunds, owedList, owedSummary, profiles, latest, now } = data;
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
        {payouts.length === 0 ? <p className="mt-1 text-sm">None.</p> : (
          <ul className="mt-2 divide-y rounded border">
            {payouts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                <span>
                  {displayName(profiles.find((x) => x.id === p.driver_id))} · {formatNaira(Number(p.amount_kobo))} · {p.status} · {when(p.created_at)}{p.status === 'pending' && ` · pending for ${age(p.created_at)}`}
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
        {Number(owedSummary.payments_owed) === 0 ? <p className="mt-1 text-sm">Nothing owed.</p> : (
          <>
          <p className="mt-1 text-sm font-medium">{formatNaira(Number(owedSummary.total_kobo))} owed across {Number(owedSummary.payments_owed)} payments{owedList.length < Number(owedSummary.payments_owed) && ` (showing ${owedList.length} of ${Number(owedSummary.payments_owed)})`}</p>
          <ul className="mt-2 divide-y rounded border">
            {owedList.map((o) => <li key={o.payment_id} className="flex justify-between p-3 text-sm"><span>Payment {o.payment_id.slice(0, 8)}</span><span>{formatNaira(Number(o.owed_kobo))}</span></li>)}
          </ul>
          </>
        )}
        {refunds.length > 0 && (
          <>
            <h3 className="mt-3 text-sm font-medium">Pending or failed refunds</h3>
            <ul className="mt-1 divide-y rounded border">
              {refunds.map((r) => <li key={r.id} className="flex justify-between p-3 text-sm"><span>Payment {r.payment_id.slice(0, 8)} · {r.status} · {when(r.created_at)}{r.status === 'pending' && ` · pending for ${age(r.created_at)}`}</span><span>{formatNaira(Number(r.amount_kobo))}</span></li>)}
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
  const [totals, payouts, refunds, owedList, owedSummary] = await Promise.all([
    db.rpc('ledger_totals').then(ok),
    db.from('payouts').select('id, driver_id, amount_kobo, status, failure_reason, created_at').in('status', ['pending', 'failed']).order('created_at', { ascending: false }).limit(100).then(ok),
    db.from('refunds').select('id, payment_id, amount_kobo, status, created_at').in('status', ['pending', 'failed']).order('created_at', { ascending: false }).limit(100).then(ok),
    db.rpc('refunds_owed').then(ok),
    db.rpc('refunds_owed_summary').then(ok),
  ]);
  const driverIds = [...new Set(payouts.map((p) => p.driver_id as string))];
  const profiles = driverIds.length ? ok(await db.from('profiles').select('id, first_name, last_name').in('id', driverIds)) : [];
  // Latest payout per driver in one query (newest first); a failed payout is retryable only while it is the latest.
  const latest = new Map<string, string>();
  if (driverIds.length) {
    const all = ok(await db.from('payouts').select('id, driver_id').in('driver_id', driverIds).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000));
    for (const p of all) if (!latest.has(p.driver_id as string)) latest.set(p.driver_id as string, p.id as string);
  }
  return { totals, payouts, refunds, owedList, owedSummary: owedSummary[0] ?? { payments_owed: 0, total_kobo: 0 }, profiles, latest, now: Date.now() };
}
