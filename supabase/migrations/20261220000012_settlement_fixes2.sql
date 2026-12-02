-- Phase 3 task 8 fix round 2: payouts remember their destination; uncapped refunds-owed totals.

alter table public.payouts
  add column bank_code text, add column bank_account_number text, add column bank_account_name text;

-- Copies the driver's bank details onto the payout row under the driver lock, so the first transfer and any re-drive
-- of this payout go to the same destination even if the driver changes their details meanwhile.
create or replace function public.start_payout(p_driver uuid, p_amount bigint, p_ref text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_app record;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('payout:' || p_driver::text, 0));
  if exists (select 1 from public.payouts where driver_id = p_driver and status = 'pending') then
    raise exception 'PAYOUT_PENDING';
  end if;
  if public.driver_available_balance(p_driver) < p_amount then raise exception 'INSUFFICIENT'; end if;
  select bank_code, bank_account_number, bank_account_name into v_app
    from public.driver_applications where user_id = p_driver;
  insert into public.payouts (driver_id, amount_kobo, transfer_ref, status, created_at,
                              bank_code, bank_account_number, bank_account_name)
    values (p_driver, p_amount, p_ref, 'pending', p_now, v_app.bank_code, v_app.bank_account_number, v_app.bank_account_name)
    returning id into v_id;
  insert into public.ledger_entries (txn_id, account, driver_id, payout_id, debit_kobo)
    values (v_txn, 'driver_available', p_driver, v_id, p_amount);
  insert into public.ledger_entries (txn_id, account, driver_id, payout_id, credit_kobo)
    values (v_txn, 'transfers_in_transit', p_driver, v_id, p_amount);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  return v_id;
end;
$$;

drop function public.claim_stale_payouts(timestamptz, int);
create function public.claim_stale_payouts(p_now timestamptz, p_stale_minutes int)
returns table (payout_id uuid, driver_id uuid, amount_kobo bigint, transfer_ref text,
               bank_code text, bank_account_number text, bank_account_name text)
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
  returning p.id, p.driver_id, p.amount_kobo, p.transfer_ref, p.bank_code, p.bank_account_number, p.bank_account_name;
end;
$$;
revoke all on function public.claim_stale_payouts(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_payouts(timestamptz, int) to service_role;

-- Full count and sum of payments still owed a refund (the list function above is capped at 200 rows).
create function public.refunds_owed_summary() returns table (payments_owed bigint, total_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select count(*)::bigint, coalesce(sum(s.owed), 0)::bigint from (
    select sum(l.credit_kobo - l.debit_kobo) as owed from public.ledger_entries l
    where l.account = 'refund_payable' and l.payment_id is not null
    group by l.payment_id having sum(l.credit_kobo - l.debit_kobo) > 0) s;
$$;
revoke all on function public.refunds_owed_summary() from public, anon, authenticated;
grant execute on function public.refunds_owed_summary() to service_role;
