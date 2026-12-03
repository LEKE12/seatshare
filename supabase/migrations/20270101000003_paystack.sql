-- Phase 5 task 4: Paystack. A transfer recipient is created once per bank account and its code cached on the driver's
-- application, which holds the bank details. The code is only valid for the account it was made for, so it is stored
-- only while the row still has those details, and cleared whenever they change.

alter table public.driver_applications add column paystack_recipient_code text;

-- Caches a recipient code on the application(s) whose bank details still match. Service only (payout runner).
create function public.set_paystack_recipient(p_bank_code text, p_account_number text, p_recipient_code text) returns void
language sql security definer set search_path = '' as $$
  update public.driver_applications
    set paystack_recipient_code = p_recipient_code
    where bank_code = p_bank_code and bank_account_number = p_account_number;
$$;
revoke all on function public.set_paystack_recipient(text, text, text) from public, anon, authenticated;
grant execute on function public.set_paystack_recipient(text, text, text) to service_role;

-- New bank details invalidate the cached recipient code (whatever path changed them).
create function public.clear_paystack_recipient() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.bank_code is distinct from old.bank_code
     or new.bank_account_number is distinct from old.bank_account_number
     or new.bank_account_name is distinct from old.bank_account_name then
    new.paystack_recipient_code := null;
  end if;
  return new;
end;
$$;
revoke all on function public.clear_paystack_recipient() from public, anon, authenticated;
grant execute on function public.clear_paystack_recipient() to service_role;

create trigger driver_applications_clear_paystack_recipient
  before update of bank_code, bank_account_number, bank_account_name on public.driver_applications
  for each row execute function public.clear_paystack_recipient();

-- ---------- reversals: Paystack fails or reverses money we already recorded as sent ----------
-- An accepted transfer or refund is recorded as paid/succeeded at once; Paystack can still fail or reverse it later.

-- 'reversed': the payout was recorded paid, then Paystack failed or reversed it and the money went back to the driver.
-- Unlike 'failed' it does not hold up due_payouts (which waits for an admin retry after 'failed'), so the next payout
-- run pays the driver again with a new transfer_ref.
alter table public.payouts drop constraint payouts_status_check,
  add constraint payouts_status_check check (status in ('pending', 'paid', 'failed', 'failed_final', 'reversed'));

-- ---------- bouncing payouts ----------
-- A payout Paystack accepts and then reverses is re-paid by the next run. Two reversals within 7 days to the driver's
-- current bank details block automatic payouts (a closed or wrong account would otherwise loop, costing a fee each
-- time) until the driver changes their bank details (the reversed payouts then no longer match) or an admin retries
-- (payout_bounce_cleared_at: only reversals after it count).
alter table public.driver_applications add column payout_bounce_cleared_at timestamptz;

-- Reversed payouts that count toward the block at p_now.
create function public.payout_bounce_count(p_driver uuid, p_now timestamptz) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int
  from public.payouts p
  join public.driver_applications da on da.user_id = p.driver_id
  where p.driver_id = p_driver and p.status = 'reversed'
    and p.completed_at > p_now - interval '7 days' and p.completed_at <= p_now
    and p.completed_at > coalesce(da.payout_bounce_cleared_at, '-infinity'::timestamptz)
    and p.bank_code is not distinct from da.bank_code
    and p.bank_account_number is not distinct from da.bank_account_number;
$$;
revoke all on function public.payout_bounce_count(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.payout_bounce_count(uuid, timestamptz) to service_role;

create function public.payout_bounce_blocked(p_driver uuid, p_now timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.payout_bounce_count(p_driver, p_now) >= 2;
$$;
revoke all on function public.payout_bounce_blocked(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.payout_bounce_blocked(uuid, timestamptz) to service_role;

-- Admin retry: earlier reversals stop counting toward the block.
create function public.clear_payout_bounce(p_driver uuid, p_now timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.driver_applications set payout_bounce_cleared_at = p_now where user_id = p_driver;
$$;
revoke all on function public.clear_payout_bounce(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.clear_payout_bounce(uuid, timestamptz) to service_role;

-- Drivers blocked at p_now, with their latest reversed payout, for /admin/money "Needs attention".
create function public.bounced_payout_drivers(p_now timestamptz)
returns table (driver_id uuid, payout_id uuid, transfer_ref text, amount_kobo bigint, reversed_at timestamptz, reversals int)
language sql stable security definer set search_path = '' as $$
  select distinct on (p.driver_id) p.driver_id, p.id, p.transfer_ref, p.amount_kobo, p.completed_at,
         public.payout_bounce_count(p.driver_id, p_now)
  from public.payouts p
  where p.status = 'reversed' and p.completed_at > p_now - interval '7 days' and p.completed_at <= p_now
    and public.payout_bounce_blocked(p.driver_id, p_now)
  order by p.driver_id, p.completed_at desc, p.id desc;
$$;
revoke all on function public.bounced_payout_drivers(timestamptz) from public, anon, authenticated;
grant execute on function public.bounced_payout_drivers(timestamptz) to service_role;

-- due_payouts (latest body: 20261220000010_settlement.sql) gains p_now and skips bounce-blocked drivers.
drop function public.due_payouts();
create function public.due_payouts(p_now timestamptz) returns table (driver_id uuid, balance_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select l.driver_id, sum(l.credit_kobo - l.debit_kobo)::bigint
  from public.ledger_entries l
  cross join public.policy_settings p
  where p.id = 1 and l.account = 'driver_available' and l.driver_id is not null
    and exists (select 1 from public.driver_applications da where da.user_id = l.driver_id and da.bank_verified_at is not null)
    and not exists (select 1 from public.payouts x where x.driver_id = l.driver_id and x.status = 'pending')
    and (select y.status from public.payouts y where y.driver_id = l.driver_id order by y.created_at desc, y.id desc limit 1)
        is distinct from 'failed'
    and not public.payout_bounce_blocked(l.driver_id, p_now)
  group by l.driver_id, p.payout_min_kobo
  having sum(l.credit_kobo - l.debit_kobo) >= p.payout_min_kobo
  order by l.driver_id;
$$;
revoke all on function public.due_payouts(timestamptz) from public, anon, authenticated;
grant execute on function public.due_payouts(timestamptz) to service_role;

-- Undoes a paid payout: reverses start_payout (Dr driver_available / Cr transfers_in_transit) and finish_payout
-- (Dr transfers_in_transit / Cr paystack_cash) in one balanced txn, so the amount is back in driver_available.
-- Idempotent: the row is locked and only a 'paid' payout is reversed. Returns null when nothing was reversed,
-- 'blocked' when this reversal is the one that blocks automatic payouts (the driver is told once), else 'reversed'.
create function public.reverse_payout(p_payout uuid, p_reason text, p_now timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_p record;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_p from public.payouts where id = p_payout for update;
  if not found or v_p.status <> 'paid' then return null; end if;
  insert into public.ledger_entries (txn_id, account, driver_id, payout_id, debit_kobo, credit_kobo) values
    (v_txn, 'paystack_cash', v_p.driver_id, p_payout, v_p.amount_kobo, 0),
    (v_txn, 'transfers_in_transit', v_p.driver_id, p_payout, 0, v_p.amount_kobo),
    (v_txn, 'transfers_in_transit', v_p.driver_id, p_payout, v_p.amount_kobo, 0),
    (v_txn, 'driver_available', v_p.driver_id, p_payout, 0, v_p.amount_kobo);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  update public.payouts
    set status = 'reversed', failure_reason = left(coalesce(p_reason, 'Transfer reversed'), 300), completed_at = p_now
    where id = p_payout;
  return case when public.payout_bounce_count(v_p.driver_id, p_now) = 2 then 'blocked' else 'reversed' end;
end;
$$;
revoke all on function public.reverse_payout(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.reverse_payout(uuid, text, timestamptz) to service_role;

-- Undoes a succeeded refund: Dr paystack_cash / Cr refund_payable (the reverse of record_refund's success posting), so
-- the amount is owed again, and the row becomes 'failed' with one more attempt ('failed_final' at 5), exactly as
-- record_refund records a failure. The refunds job then retries it under the existing cap.
-- Idempotent: payment then refund are locked and only a 'succeeded' refund is reversed. Returns true when reversed.
create function public.reverse_refund(p_refund_ref text, p_provider_ref text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid;
  v_r record;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select payment_id into v_payment from public.refunds where refund_ref = p_refund_ref;
  if not found then return false; end if;
  perform 1 from public.payments where id = v_payment for update;
  select * into v_r from public.refunds where refund_ref = p_refund_ref for update;
  if v_r.status <> 'succeeded' then return false; end if;
  insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo, credit_kobo) values
    (v_txn, 'paystack_cash', v_payment, v_r.amount_kobo, 0),
    (v_txn, 'refund_payable', v_payment, 0, v_r.amount_kobo);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  update public.refunds
    set status = case when v_r.attempts + 1 >= 5 then 'failed_final' else 'failed' end,
        attempts = v_r.attempts + 1,
        provider_ref = coalesce(p_provider_ref, v_r.provider_ref)
    where id = v_r.id;
  return true;
end;
$$;
revoke all on function public.reverse_refund(text, text) from public, anon, authenticated;
grant execute on function public.reverse_refund(text, text) to service_role;
