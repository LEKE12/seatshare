-- Phase 3 task 8: settlement. Release of driver earnings, refunds to passengers, driver payouts.
-- Every money change is one balanced ledger transaction under row locks. bookings.released_at/disputed_at already exist (task 1).

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles on delete restrict,
  amount_kobo bigint not null check (amount_kobo > 0),
  transfer_ref text not null unique,
  status text not null check (status in ('pending', 'paid', 'failed')),
  failure_reason text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index payouts_driver_idx on public.payouts (driver_id, created_at desc);
alter table public.payouts enable row level security;
revoke insert, update, delete, truncate on public.payouts from anon, authenticated;
create policy payouts_select on public.payouts for select to authenticated
  using (driver_id = (select auth.uid()) or (select public.is_admin()));

-- 'pending' is the claim made before the provider call (start_refund); record_refund finalises it.
create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments on delete restrict,
  amount_kobo bigint not null check (amount_kobo > 0),
  refund_ref text not null unique,
  status text not null check (status in ('pending', 'succeeded', 'failed')),
  provider_ref text,
  created_at timestamptz not null default now()
);
create index refunds_payment_idx on public.refunds (payment_id, created_at desc);
alter table public.refunds enable row level security;
revoke all on public.refunds from anon, authenticated;

-- Fake provider state (dev/test only). fake_presets forces a failure: kind 'transfer' keyed by bank account number,
-- kind 'refund' keyed by the payment reference.
create table public.fake_transfers (
  transfer_ref text primary key,
  amount_kobo bigint not null,
  status text not null check (status in ('success', 'failed')),
  created_at timestamptz not null default now()
);
create table public.fake_refunds (
  refund_ref text primary key,
  reference text not null,
  amount_kobo bigint not null,
  status text not null check (status in ('success', 'failed')),
  created_at timestamptz not null default now()
);
create table public.fake_presets (
  kind text not null check (kind in ('transfer', 'refund')),
  key text not null,
  primary key (kind, key)
);
alter table public.fake_transfers enable row level security;
alter table public.fake_refunds enable row level security;
alter table public.fake_presets enable row level security;
revoke all on public.fake_transfers, public.fake_refunds, public.fake_presets from anon, authenticated;

-- Payout legs have no passenger payment: they carry the driver and the payout instead.
alter table public.ledger_entries add column payout_id uuid references public.payouts on delete restrict;
alter table public.ledger_entries drop constraint ledger_entries_payment_required;
alter table public.ledger_entries add constraint ledger_entries_payment_required check (
  (payment_id is not null or account not in ('driver_payable', 'refund_payable'))
  and (payment_id is not null or payout_id is not null or account <> 'paystack_cash'));
create index ledger_entries_payout_idx on public.ledger_entries (payout_id) where payout_id is not null;

-- ---------- release ----------

-- Bookings whose driver share is ready to move to driver_available.
create function public.due_releases(p_now timestamptz) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id
  from public.bookings b
  join public.trip_instances i on i.id = b.trip_instance_id
  cross join public.policy_settings p
  where p.id = 1
    and b.released_at is null and b.disputed_at is null
    and b.status in ('completed', 'no_show', 'cancelled_by_passenger')
    and i.status in ('completed', 'cancelled')
    and coalesce(i.ended_at, i.cancelled_at) + make_interval(mins => p.release_after_minutes) <= p_now
    and (select coalesce(sum(l.credit_kobo - l.debit_kobo), 0) from public.ledger_entries l
         where l.booking_id = b.id and l.account = 'driver_payable') > 0
  order by b.id;
$$;
revoke all on function public.due_releases(timestamptz) from public, anon, authenticated;
grant execute on function public.due_releases(timestamptz) to service_role;

-- Moves the booking's whole driver_payable balance to driver_available. Returns the amount; 0 when already released,
-- disputed, not in a releasable status, or nothing is left. The booking row lock makes a second call a no-op.
create function public.release_booking(p_booking uuid, p_now timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_bal bigint;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.released_at is not null or v_b.disputed_at is not null
     or v_b.status not in ('completed', 'no_show', 'cancelled_by_passenger') then
    return 0;
  end if;
  select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = v_b.trip_instance_id;
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_bal from public.ledger_entries
    where booking_id = p_booking and account = 'driver_payable';
  if v_bal <= 0 then return 0; end if;
  insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
    values (v_txn, 'driver_payable', v_driver, p_booking, v_b.payment_id, v_bal);
  insert into public.ledger_entries (txn_id, account, driver_id, booking_id, credit_kobo)
    values (v_txn, 'driver_available', v_driver, p_booking, v_bal);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  update public.bookings set released_at = p_now where id = p_booking;
  return v_bal;
end;
$$;
revoke all on function public.release_booking(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.release_booking(uuid, timestamptz) to service_role;

-- ---------- refunds ----------

create function public.refund_balance(p_payment uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(credit_kobo - debit_kobo), 0)::bigint from public.ledger_entries
  where payment_id = p_payment and account = 'refund_payable';
$$;
revoke all on function public.refund_balance(uuid) from public, anon, authenticated;
grant execute on function public.refund_balance(uuid) to service_role;

-- Payments owed a refund, with no pending refund and no failed one in the last hour.
create function public.due_refunds(p_now timestamptz) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select l.payment_id from public.ledger_entries l
  where l.account = 'refund_payable' and l.payment_id is not null
  group by l.payment_id
  having sum(l.credit_kobo - l.debit_kobo) > 0
    and not exists (
      select 1 from public.refunds r where r.payment_id = l.payment_id
        and (r.status = 'pending' or (r.status = 'failed' and r.created_at > p_now - interval '1 hour')))
  order by l.payment_id;
$$;
revoke all on function public.due_refunds(timestamptz) from public, anon, authenticated;
grant execute on function public.due_refunds(timestamptz) to service_role;

-- Claim step, before the provider call: locks the payment and inserts a 'pending' refund for the whole balance.
-- Returns the amount, or 0 when a pending refund exists, a refund failed within the last hour, or nothing is owed.
create function public.start_refund(p_payment uuid, p_refund_ref text, p_now timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_bal bigint;
begin
  perform 1 from public.payments where id = p_payment for update;
  if not found then return 0; end if;
  if exists (select 1 from public.refunds where payment_id = p_payment
             and (status = 'pending' or (status = 'failed' and created_at > p_now - interval '1 hour'))) then
    return 0;
  end if;
  v_bal := public.refund_balance(p_payment);
  if v_bal <= 0 then return 0; end if;
  insert into public.refunds (payment_id, amount_kobo, refund_ref, status, created_at)
    values (p_payment, v_bal, p_refund_ref, 'pending', p_now);
  return v_bal;
end;
$$;
revoke all on function public.start_refund(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.start_refund(uuid, text, timestamptz) to service_role;

-- Finalises the pending refund claimed by start_refund. Success: Dr refund_payable / Cr paystack_cash, 'succeeded'.
-- Failure: 'failed', no ledger. Errors: NOT_PENDING (unknown ref, or already finalised).
create function public.record_refund(p_refund_ref text, p_ok boolean, p_provider_ref text) returns void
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
    update public.refunds set status = 'failed', provider_ref = p_provider_ref where id = v_r.id;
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

create function public.driver_available_balance(p_driver uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(credit_kobo - debit_kobo), 0)::bigint from public.ledger_entries
  where driver_id = p_driver and account = 'driver_available';
$$;
revoke all on function public.driver_available_balance(uuid) from public, anon, authenticated;
grant execute on function public.driver_available_balance(uuid) to service_role;

-- Drivers owed at least payout_min_kobo with a verified bank account, no pending payout, and whose latest payout did not fail
-- (a failed payout waits for an admin retry instead of looping on every run).
create function public.due_payouts() returns table (driver_id uuid, balance_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select l.driver_id, sum(l.credit_kobo - l.debit_kobo)::bigint
  from public.ledger_entries l
  cross join public.policy_settings p
  where p.id = 1 and l.account = 'driver_available' and l.driver_id is not null
    and exists (select 1 from public.driver_applications da where da.user_id = l.driver_id and da.bank_verified_at is not null)
    and not exists (select 1 from public.payouts x where x.driver_id = l.driver_id and x.status = 'pending')
    and (select y.status from public.payouts y where y.driver_id = l.driver_id order by y.created_at desc, y.id desc limit 1)
        is distinct from 'failed'
  group by l.driver_id, p.payout_min_kobo
  having sum(l.credit_kobo - l.debit_kobo) >= p.payout_min_kobo
  order by l.driver_id;
$$;
revoke all on function public.due_payouts() from public, anon, authenticated;
grant execute on function public.due_payouts() to service_role;

-- Locks the driver (advisory lock), then moves p_amount from driver_available to transfers_in_transit and inserts a 'pending' payout.
-- Errors: INVALID (amount <= 0), PAYOUT_PENDING (one already pending), INSUFFICIENT (balance below the amount).
create function public.start_payout(p_driver uuid, p_amount bigint, p_ref text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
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
  insert into public.payouts (driver_id, amount_kobo, transfer_ref, status, created_at)
    values (p_driver, p_amount, p_ref, 'pending', p_now) returning id into v_id;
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
revoke all on function public.start_payout(uuid, bigint, text, timestamptz) from public, anon, authenticated;
grant execute on function public.start_payout(uuid, bigint, text, timestamptz) to service_role;

-- Settles a pending payout. ok: Dr transfers_in_transit / Cr paystack_cash, 'paid'.
-- Failed: Dr transfers_in_transit / Cr driver_available (money back to the driver), 'failed'. Errors: NOT_PENDING.
create function public.finish_payout(p_payout uuid, p_ok boolean, p_reason text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_p record;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_p from public.payouts where id = p_payout for update;
  if not found or v_p.status <> 'pending' then raise exception 'NOT_PENDING'; end if;
  insert into public.ledger_entries (txn_id, account, driver_id, payout_id, debit_kobo)
    values (v_txn, 'transfers_in_transit', v_p.driver_id, p_payout, v_p.amount_kobo);
  insert into public.ledger_entries (txn_id, account, driver_id, payout_id, credit_kobo)
    values (v_txn, case when p_ok then 'paystack_cash' else 'driver_available' end, v_p.driver_id, p_payout, v_p.amount_kobo);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  update public.payouts
    set status = case when p_ok then 'paid' else 'failed' end,
        failure_reason = case when p_ok then null else left(coalesce(p_reason, 'Transfer failed'), 300) end,
        completed_at = p_now
    where id = p_payout;
end;
$$;
revoke all on function public.finish_payout(uuid, boolean, text, timestamptz) from public, anon, authenticated;
grant execute on function public.finish_payout(uuid, boolean, text, timestamptz) to service_role;
