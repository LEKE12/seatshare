-- Phase 3 task 8 fix round 1: recover stuck pending refunds/payouts, and aggregate money totals in SQL (no 1000-row cap).

alter table public.refunds add column attempted_at timestamptz, add column attempts int not null default 0;
alter table public.payouts add column attempted_at timestamptz, add column attempts int not null default 0;

-- Atomically claims pending refunds idle for >= p_stale_minutes (created or last attempted) and stamps attempted_at,
-- so two runners can never re-drive the same row. The caller re-sends the SAME refund_ref to the provider, then record_refund.
create function public.claim_stale_refunds(p_now timestamptz, p_stale_minutes int)
returns table (refund_ref text, payment_id uuid, amount_kobo bigint)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with c as (
    select r.id from public.refunds r
    where r.status = 'pending' and coalesce(r.attempted_at, r.created_at) <= p_now - make_interval(mins => p_stale_minutes)
    order by r.created_at for update skip locked
  )
  update public.refunds r set attempted_at = p_now, attempts = r.attempts + 1
  from c where r.id = c.id
  returning r.refund_ref, r.payment_id, r.amount_kobo;
end;
$$;
revoke all on function public.claim_stale_refunds(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_refunds(timestamptz, int) to service_role;

create function public.claim_stale_payouts(p_now timestamptz, p_stale_minutes int)
returns table (payout_id uuid, driver_id uuid, amount_kobo bigint, transfer_ref text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with c as (
    select p.id from public.payouts p
    where p.status = 'pending' and coalesce(p.attempted_at, p.created_at) <= p_now - make_interval(mins => p_stale_minutes)
    order by p.created_at for update skip locked
  )
  update public.payouts p set attempted_at = p_now, attempts = p.attempts + 1
  from c where p.id = c.id
  returning p.id, p.driver_id, p.amount_kobo, p.transfer_ref;
end;
$$;
revoke all on function public.claim_stale_payouts(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_payouts(timestamptz, int) to service_role;

create function public.ledger_totals() returns table (account text, debit_kobo bigint, credit_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select l.account, coalesce(sum(l.debit_kobo), 0)::bigint, coalesce(sum(l.credit_kobo), 0)::bigint
  from public.ledger_entries l group by l.account order by l.account;
$$;
revoke all on function public.ledger_totals() from public, anon, authenticated;
grant execute on function public.ledger_totals() to service_role;

create function public.refunds_owed() returns table (payment_id uuid, owed_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select l.payment_id, sum(l.credit_kobo - l.debit_kobo)::bigint
  from public.ledger_entries l where l.account = 'refund_payable' and l.payment_id is not null
  group by l.payment_id having sum(l.credit_kobo - l.debit_kobo) > 0
  order by 2 desc, 1 limit 200;
$$;
revoke all on function public.refunds_owed() from public, anon, authenticated;
grant execute on function public.refunds_owed() to service_role;

-- pending: driver_payable balance of earned, unreleased bookings; available: driver_available balance; paid: paid payouts.
create function public.driver_earnings_totals(p_driver uuid)
returns table (pending_kobo bigint, available_kobo bigint, paid_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
      join public.bookings b on b.id = l.booking_id
      where l.driver_id = p_driver and l.account = 'driver_payable' and b.released_at is null
        and b.status in ('completed', 'no_show', 'cancelled_by_passenger')), 0)::bigint,
    public.driver_available_balance(p_driver),
    coalesce((select sum(p.amount_kobo) from public.payouts p where p.driver_id = p_driver and p.status = 'paid'), 0)::bigint;
$$;
revoke all on function public.driver_earnings_totals(uuid) from public, anon, authenticated;
grant execute on function public.driver_earnings_totals(uuid) to service_role;
