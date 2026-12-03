-- Phase 5 task 1: safe refund and payout retries, a retry cap with failed rows shown to staff, and an emergency SMS limit.
--
-- refunds.attempts / payouts.attempts already exist (20261220000011). They count provider tries that did not succeed:
--   * each stale re-drive claim adds one (the earlier try's outcome is unknown and a re-send may follow);
--   * a re-drive that finds the provider still processing gives its attempt back (release_*_attempt);
--   * a refund the provider reports failed adds one (record_refund), and the next hourly refund of the same payment
--     starts from the previous failed row's count, so the hourly retry of a failing refund is capped too.
-- At 5 attempts a row becomes 'failed_final': it is never re-driven or retried automatically and /admin/money lists it
-- under "Needs attention". No ledger change: a refund stays owed (refund_payable), a payout's money stays in
-- transfers_in_transit, because the provider may or may not have moved it. Staff reconcile with the provider.

alter table public.refunds drop constraint refunds_status_check,
  add constraint refunds_status_check check (status in ('pending', 'succeeded', 'failed', 'failed_final'));
alter table public.payouts drop constraint payouts_status_check,
  add constraint payouts_status_check check (status in ('pending', 'paid', 'failed', 'failed_final'));
create index refunds_failed_final_idx on public.refunds (created_at desc) where status = 'failed_final';
create index payouts_failed_final_idx on public.payouts (created_at desc) where status = 'failed_final';

-- ---------- refunds ----------

-- Atomically claims pending refunds idle for >= p_stale_minutes and stamps attempted_at / attempts, so two runners can
-- never re-drive the same row. Rows that already used 5 attempts become failed_final instead (a runner died mid re-drive).
-- Returns created_at as claimed_at: the provider lookup matches a refund made after the claim.
drop function public.claim_stale_refunds(timestamptz, int);
create function public.claim_stale_refunds(p_now timestamptz, p_stale_minutes int)
returns table (refund_ref text, payment_id uuid, amount_kobo bigint, claimed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  update public.refunds r set status = 'failed_final'
    where r.status = 'pending' and r.attempts >= 5
      and coalesce(r.attempted_at, r.created_at) <= p_now - make_interval(mins => p_stale_minutes);
  return query
  with c as (
    select r.id from public.refunds r
    where r.status = 'pending' and r.attempts < 5
      and coalesce(r.attempted_at, r.created_at) <= p_now - make_interval(mins => p_stale_minutes)
    order by r.created_at for update skip locked
  )
  update public.refunds r set attempted_at = p_now, attempts = r.attempts + 1
  from c where r.id = c.id
  returning r.refund_ref, r.payment_id, r.amount_kobo, r.created_at;
end;
$$;
revoke all on function public.claim_stale_refunds(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_refunds(timestamptz, int) to service_role;

-- A re-drive found the provider still processing the refund: the claim gives its attempt back; the row stays pending.
create function public.release_refund_attempt(p_refund_ref text) returns void
language sql security definer set search_path = '' as $$
  update public.refunds set attempts = greatest(attempts - 1, 0) where refund_ref = p_refund_ref and status = 'pending';
$$;
revoke all on function public.release_refund_attempt(text) from public, anon, authenticated;
grant execute on function public.release_refund_attempt(text) to service_role;

-- A re-drive threw (provider unreachable, lookup error): once the row has used 5 attempts it becomes failed_final.
-- Returns the row's status afterwards (null for an unknown ref).
create function public.fail_refund_attempt(p_refund_ref text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  update public.refunds set status = 'failed_final'
    where refund_ref = p_refund_ref and status = 'pending' and attempts >= 5;
  select status into v_status from public.refunds where refund_ref = p_refund_ref;
  return v_status;
end;
$$;
revoke all on function public.fail_refund_attempt(text) from public, anon, authenticated;
grant execute on function public.fail_refund_attempt(text) to service_role;

-- Payments owed a refund, with no pending refund, no failed one in the last hour and none given up (failed_final).
create or replace function public.due_refunds(p_now timestamptz) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select l.payment_id from public.ledger_entries l
  where l.account = 'refund_payable' and l.payment_id is not null
  group by l.payment_id
  having sum(l.credit_kobo - l.debit_kobo) > 0
    and not exists (
      select 1 from public.refunds r where r.payment_id = l.payment_id
        and (r.status in ('pending', 'failed_final') or (r.status = 'failed' and r.created_at > p_now - interval '1 hour')))
  order by l.payment_id;
$$;
revoke all on function public.due_refunds(timestamptz) from public, anon, authenticated;
grant execute on function public.due_refunds(timestamptz) to service_role;

-- Claim step, before the provider call: locks the payment and inserts a 'pending' refund for the whole balance.
-- Returns the amount, or 0 when a pending refund exists, a refund failed within the last hour, one was given up
-- (failed_final), or nothing is owed. A retry after a failed refund carries that row's attempts forward.
create or replace function public.start_refund(p_payment uuid, p_refund_ref text, p_now timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_bal bigint;
  v_last record;
begin
  perform 1 from public.payments where id = p_payment for update;
  if not found then return 0; end if;
  if exists (select 1 from public.refunds where payment_id = p_payment
             and (status in ('pending', 'failed_final') or (status = 'failed' and created_at > p_now - interval '1 hour'))) then
    return 0;
  end if;
  v_bal := public.refund_balance(p_payment);
  if v_bal <= 0 then return 0; end if;
  select status, attempts into v_last from public.refunds where payment_id = p_payment
    order by created_at desc, id desc limit 1;
  insert into public.refunds (payment_id, amount_kobo, refund_ref, status, created_at, attempts)
    values (p_payment, v_bal, p_refund_ref, 'pending', p_now,
            case when v_last.status = 'failed' then v_last.attempts else 0 end);
  return v_bal;
end;
$$;
revoke all on function public.start_refund(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.start_refund(uuid, text, timestamptz) to service_role;

-- Finalises the pending refund claimed by start_refund. Success: Dr refund_payable / Cr paystack_cash, 'succeeded'.
-- Failure: no ledger, one more attempt, and 'failed' (retried after an hour) or 'failed_final' at 5 attempts.
-- Errors: NOT_PENDING (unknown ref, or already finalised).
create or replace function public.record_refund(p_refund_ref text, p_ok boolean, p_provider_ref text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid;
  v_r record;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select payment_id into v_payment from public.refunds where refund_ref = p_refund_ref;
  if not found then raise exception 'NOT_PENDING'; end if;
  perform 1 from public.payments where id = v_payment for update;
  select * into v_r from public.refunds where refund_ref = p_refund_ref for update;
  if v_r.status <> 'pending' then raise exception 'NOT_PENDING'; end if;
  if not p_ok then
    update public.refunds
      set status = case when v_r.attempts + 1 >= 5 then 'failed_final' else 'failed' end,
          attempts = v_r.attempts + 1,
          provider_ref = p_provider_ref
      where id = v_r.id;
    return;
  end if;
  insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo)
    values (v_txn, 'refund_payable', v_payment, v_r.amount_kobo);
  insert into public.ledger_entries (txn_id, account, payment_id, credit_kobo)
    values (v_txn, 'paystack_cash', v_payment, v_r.amount_kobo);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  if public.refund_balance(v_payment) < 0 then raise exception 'NEGATIVE_BALANCE'; end if;
  update public.refunds set status = 'succeeded', provider_ref = p_provider_ref where id = v_r.id;
end;
$$;
revoke all on function public.record_refund(text, boolean, text) from public, anon, authenticated;
grant execute on function public.record_refund(text, boolean, text) to service_role;

-- ---------- payouts ----------

-- As claim_stale_refunds: claims stale pending payouts (attempts + 1) and gives up on those that used 5 attempts.
-- A given-up payout keeps its money in transfers_in_transit for staff to reconcile.
create or replace function public.claim_stale_payouts(p_now timestamptz, p_stale_minutes int)
returns table (payout_id uuid, driver_id uuid, amount_kobo bigint, transfer_ref text,
               bank_code text, bank_account_number text, bank_account_name text)
language plpgsql security definer set search_path = '' as $$
begin
  update public.payouts p set status = 'failed_final', completed_at = p_now
    where p.status = 'pending' and p.attempts >= 5
      and coalesce(p.attempted_at, p.created_at) <= p_now - make_interval(mins => p_stale_minutes);
  return query
  with c as (
    select p.id from public.payouts p
    where p.status = 'pending' and p.attempts < 5
      and coalesce(p.attempted_at, p.created_at) <= p_now - make_interval(mins => p_stale_minutes)
    order by p.created_at for update skip locked
  )
  update public.payouts p set attempted_at = p_now, attempts = p.attempts + 1
  from c where p.id = c.id
  returning p.id, p.driver_id, p.amount_kobo, p.transfer_ref, p.bank_code, p.bank_account_number, p.bank_account_name;
end;
$$;
revoke all on function public.claim_stale_payouts(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_payouts(timestamptz, int) to service_role;

create function public.release_payout_attempt(p_payout uuid) returns void
language sql security definer set search_path = '' as $$
  update public.payouts set attempts = greatest(attempts - 1, 0) where id = p_payout and status = 'pending';
$$;
revoke all on function public.release_payout_attempt(uuid) from public, anon, authenticated;
grant execute on function public.release_payout_attempt(uuid) to service_role;

create function public.fail_payout_attempt(p_payout uuid, p_now timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  update public.payouts set status = 'failed_final', completed_at = p_now
    where id = p_payout and status = 'pending' and attempts >= 5;
  select status into v_status from public.payouts where id = p_payout;
  return v_status;
end;
$$;
revoke all on function public.fail_payout_attempt(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fail_payout_attempt(uuid, timestamptz) to service_role;

-- ---------- emergency SMS limit ----------

-- One row per batch of emergency SMS sent to a user's contacts (staff SMS to admins is not limited). Service only.
create table public.emergency_sms_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  sent_at timestamptz not null
);
create index emergency_sms_log_user_idx on public.emergency_sms_log (user_id, sent_at desc);
alter table public.emergency_sms_log enable row level security;
revoke all on public.emergency_sms_log from anon, authenticated;

-- True unless the user already sent 3 emergency contact SMS batches in the 60 minutes before p_now.
create function public.can_send_emergency_sms(p_user uuid, p_now timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < 3 from public.emergency_sms_log
  where user_id = p_user and sent_at > p_now - interval '60 minutes' and sent_at <= p_now;
$$;
revoke all on function public.can_send_emergency_sms(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.can_send_emergency_sms(uuid, timestamptz) to service_role;
