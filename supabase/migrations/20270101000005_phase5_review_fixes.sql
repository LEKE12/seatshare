-- Phase 5 final review fixes (I4): an outage no longer uses up the retry cap, stale re-drives back off, a given-up
-- (failed_final) refund no longer blocks a payment's later refunds, and staff can retry a given-up refund or payout.
--
-- Attempts now count only tries the provider confirmed as failed or re-sends that did not succeed:
--   * a stale re-drive claim stamps attempted_at but no longer adds an attempt, so a lookup that throws or times out
--     (provider unreachable) costs nothing and the row is simply asked again later;
--   * record_refund (a confirmed failure) adds one, as before;
--   * fail_refund_attempt / fail_payout_attempt are called after a re-send that failed (threw or gave no answer) and
--     add one, turning the row failed_final at 5.
-- A stale row is re-claimed only after p_stale_minutes × 2^attempts since its last try (10, 20, 40, 80, 160 min).
-- release_refund_attempt / release_payout_attempt are no longer called (nothing to give back); they stay defined.

-- ---------- refunds ----------

-- Latest body: 20270101000001_retry_safety.sql. Now: backoff by attempts, and the claim no longer adds an attempt.
create or replace function public.claim_stale_refunds(p_now timestamptz, p_stale_minutes int)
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
      and coalesce(r.attempted_at, r.created_at) <= p_now - make_interval(mins => p_stale_minutes * (1 << r.attempts))
    order by r.created_at for update skip locked
  )
  update public.refunds r set attempted_at = p_now
  from c where r.id = c.id
  returning r.refund_ref, r.payment_id, r.amount_kobo, r.created_at;
end;
$$;
revoke all on function public.claim_stale_refunds(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_refunds(timestamptz, int) to service_role;

-- Latest body: 20270101000001_retry_safety.sql. Now called after a re-send that failed: it adds the attempt itself,
-- and the row becomes failed_final once it has used 5. Returns the row's status afterwards (null for an unknown ref).
create or replace function public.fail_refund_attempt(p_refund_ref text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  update public.refunds
    set attempts = attempts + 1,
        status = case when attempts + 1 >= 5 then 'failed_final' else status end
    where refund_ref = p_refund_ref and status = 'pending';
  select status into v_status from public.refunds where refund_ref = p_refund_ref;
  return v_status;
end;
$$;
revoke all on function public.fail_refund_attempt(text) from public, anon, authenticated;
grant execute on function public.fail_refund_attempt(text) to service_role;

-- What a payment still owes that is not tied up in a given-up (failed_final) refund: that amount may or may not have
-- reached the passenger, so only staff may settle it; anything owed beyond it is refunded as usual.
create function public.refund_claimable(p_payment uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select public.refund_balance(p_payment)
       - coalesce((select sum(r.amount_kobo) from public.refunds r
                   where r.payment_id = p_payment and r.status = 'failed_final'), 0)::bigint;
$$;
revoke all on function public.refund_claimable(uuid) from public, anon, authenticated;
grant execute on function public.refund_claimable(uuid) to service_role;

-- Latest body: 20270101000001_retry_safety.sql. Now: a failed_final refund no longer blocks the payment; only the
-- amount owed beyond it is due.
create or replace function public.due_refunds(p_now timestamptz) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select l.payment_id from public.ledger_entries l
  where l.account = 'refund_payable' and l.payment_id is not null
  group by l.payment_id
  having sum(l.credit_kobo - l.debit_kobo)
         - coalesce((select sum(f.amount_kobo) from public.refunds f
                     where f.payment_id = l.payment_id and f.status = 'failed_final'), 0) > 0
    and not exists (
      select 1 from public.refunds r where r.payment_id = l.payment_id
        and (r.status = 'pending' or (r.status = 'failed' and r.created_at > p_now - interval '1 hour')))
  order by l.payment_id;
$$;
revoke all on function public.due_refunds(timestamptz) from public, anon, authenticated;
grant execute on function public.due_refunds(timestamptz) to service_role;

-- Latest body: 20270101000001_retry_safety.sql. Now: a failed_final refund no longer blocks the claim; the claim is
-- for what is owed beyond the given-up amount (refund_claimable). Returns 0 when a pending refund exists, a refund
-- failed within the last hour, or nothing claimable is owed. A retry after a failed refund carries its attempts forward.
create or replace function public.start_refund(p_payment uuid, p_refund_ref text, p_now timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_bal bigint;
  v_last record;
begin
  perform 1 from public.payments where id = p_payment for update;
  if not found then return 0; end if;
  if exists (select 1 from public.refunds where payment_id = p_payment
             and (status = 'pending' or (status = 'failed' and created_at > p_now - interval '1 hour'))) then
    return 0;
  end if;
  v_bal := public.refund_claimable(p_payment);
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

-- Staff "Retry" on a given-up refund: back to pending with no attempts used, so the next refunds run re-drives it
-- (asking the provider first, then re-sending with the same refund_ref only if the provider has no record).
-- Refused (false) unless the row is failed_final and the payment has no other pending refund.
create function public.retry_failed_final_refund(p_refund uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid;
begin
  select payment_id into v_payment from public.refunds where id = p_refund;
  if not found then return false; end if;
  perform 1 from public.payments where id = v_payment for update;
  perform 1 from public.refunds where id = p_refund and status = 'failed_final' for update;
  if not found then return false; end if;
  if exists (select 1 from public.refunds where payment_id = v_payment and status = 'pending') then return false; end if;
  update public.refunds set status = 'pending', attempts = 0, attempted_at = null where id = p_refund;
  return true;
end;
$$;
revoke all on function public.retry_failed_final_refund(uuid) from public, anon, authenticated;
grant execute on function public.retry_failed_final_refund(uuid) to service_role;

-- ---------- payouts ----------

-- Latest body: 20270101000001_retry_safety.sql. Now: backoff by attempts, and the claim no longer adds an attempt.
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
      and coalesce(p.attempted_at, p.created_at) <= p_now - make_interval(mins => p_stale_minutes * (1 << p.attempts))
    order by p.created_at for update skip locked
  )
  update public.payouts p set attempted_at = p_now
  from c where p.id = c.id
  returning p.id, p.driver_id, p.amount_kobo, p.transfer_ref, p.bank_code, p.bank_account_number, p.bank_account_name;
end;
$$;
revoke all on function public.claim_stale_payouts(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_stale_payouts(timestamptz, int) to service_role;

-- Latest body: 20270101000001_retry_safety.sql. As fail_refund_attempt: adds the attempt of a failed re-send.
create or replace function public.fail_payout_attempt(p_payout uuid, p_now timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  update public.payouts
    set attempts = attempts + 1,
        status = case when attempts + 1 >= 5 then 'failed_final' else status end,
        completed_at = case when attempts + 1 >= 5 then p_now else completed_at end
    where id = p_payout and status = 'pending';
  select status into v_status from public.payouts where id = p_payout;
  return v_status;
end;
$$;
revoke all on function public.fail_payout_attempt(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fail_payout_attempt(uuid, timestamptz) to service_role;

-- Staff "Retry" on a given-up payout: back to pending with no attempts used (its money never left
-- transfers_in_transit), so the next payouts run re-drives it with the same transfer_ref after asking the provider.
-- Refused (false) unless the row is failed_final and the driver has no other pending payout.
create function public.retry_failed_final_payout(p_payout uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_driver uuid;
begin
  select driver_id into v_driver from public.payouts where id = p_payout;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('payout:' || v_driver::text, 0)); -- start_payout's per-driver lock
  perform 1 from public.payouts where id = p_payout and status = 'failed_final' for update;
  if not found then return false; end if;
  if exists (select 1 from public.payouts where driver_id = v_driver and status = 'pending') then return false; end if;
  update public.payouts set status = 'pending', attempts = 0, attempted_at = null, completed_at = null where id = p_payout;
  return true;
end;
$$;
revoke all on function public.retry_failed_final_payout(uuid) from public, anon, authenticated;
grant execute on function public.retry_failed_final_payout(uuid) to service_role;
