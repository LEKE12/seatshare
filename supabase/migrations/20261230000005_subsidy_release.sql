-- Phase 4 task 5: the company pays its subsidy share when the driver's earnings are released; dispute refunds after
-- release give the company its share back. The company accounts and ledger_entries.company_id came in 20261230000004.

-- ---------- schema ----------

-- Company payments (top-ups, invoice payments) are Task 6's table: the column comes now, its foreign key in Task 6.
alter table public.ledger_entries add column company_payment_id uuid;
alter table public.ledger_entries drop constraint ledger_entries_payment_required;
alter table public.ledger_entries add constraint ledger_entries_payment_required check (
  (payment_id is not null or account not in ('driver_payable', 'refund_payable'))
  and (payment_id is not null or payout_id is not null or company_payment_id is not null or account <> 'paystack_cash'));
create index ledger_entries_company_payment_idx on public.ledger_entries (company_payment_id) where company_payment_id is not null;

alter table public.bookings
  add column subsidy_released_kobo bigint not null default 0 check (subsidy_released_kobo >= 0),
  -- The refund tier of a passenger cancel. A ₦0 booking keeps nothing in driver_payable, so release needs the tier to know
  -- how much of the seat the driver kept (the company pays that fraction of the subsidy).
  add column cancel_refund_tier text check (cancel_refund_tier in ('full', 'half', 'none'));

-- ---------- the company share ----------

-- What the company pays toward a finished booking at release. p_kept is the booking's driver_payable balance (what the
-- passenger paid and did not get back).
--   completed / no_show       → the whole subsidy
--   cancelled_by_passenger    → floor(subsidy × kept / (seat − subsidy)); for a ₦0 booking (nothing paid) the fraction the
--                               driver keeps under the cancel tier: 'full' 0, 'half' floor(subsidy × (100 − half_pct) / 100)
--                               (floor(subsidy / 2) at the default 50 %, the same flooring as the half refund), 'none' all
--   anything else             → 0
create function public._subsidy_share(
  p_status text, p_seat bigint, p_subsidy bigint, p_kept bigint, p_cancel_tier text
) returns bigint
language sql stable security definer set search_path = '' as $$
  select case
    when p_subsidy <= 0 then 0
    when p_status in ('completed', 'no_show') then p_subsidy
    when p_status = 'cancelled_by_passenger' and p_seat - p_subsidy > 0 then
      least(p_subsidy, (p_subsidy * greatest(p_kept, 0)) / (p_seat - p_subsidy)) -- integer division floors
    when p_status = 'cancelled_by_passenger' then
      case p_cancel_tier
        when 'none' then p_subsidy
        when 'half' then (p_subsidy * (100 - (select p.passenger_half_refund_pct from public.policy_settings p where p.id = 1))) / 100
        else 0
      end
    else 0
  end::bigint;
$$;
revoke all on function public._subsidy_share(text, bigint, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public._subsidy_share(text, bigint, bigint, bigint, text) to service_role;

-- The company share each booking would get at release, for unreleased bookings (driver earnings "pending").
create function public.subsidy_shares(p_bookings uuid[]) returns table (booking_id uuid, share_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select b.id, public._subsidy_share(b.status, b.seat_price_kobo, b.subsidy_kobo,
    coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
              where l.booking_id = b.id and l.account = 'driver_payable'), 0)::bigint,
    b.cancel_refund_tier)
  from public.bookings b
  where b.id = any (p_bookings) and b.subsidy_kobo > 0 and b.released_at is null;
$$;
revoke all on function public.subsidy_shares(uuid[]) from public, anon, authenticated;
grant execute on function public.subsidy_shares(uuid[]) to service_role;

-- ---------- cancel_booking_passenger ----------
-- Redefined from 20261230000004_subsidy_booking.sql. Only change: the tier is stored on the booking.

create or replace function public.cancel_booking_passenger(p_booking uuid, p_passenger uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst_id uuid;
  v_inst record;
  v_b record;
  v_pol public.policy_settings;
  v_hours numeric;
  v_tier text;
  v_dp_bal bigint;
  v_fee_bal bigint;
  v_dp bigint;
  v_fee bigint := 0;
  v_paid bigint;
begin
  select trip_instance_id into v_inst_id from public.bookings where id = p_booking and passenger_id = p_passenger;
  if not found then raise exception 'NOT_CANCELLABLE'; end if;
  -- Instance first, then the booking: the same order the driver cancel uses.
  select i.id, i.status, i.departure_at, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_inst_id for update of i;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.passenger_id <> p_passenger or v_b.status not in ('requested', 'confirmed') or v_inst.status <> 'scheduled' then
    raise exception 'NOT_CANCELLABLE';
  end if;
  -- After departure the driver no-show job and the dispute flow own the booking.
  if v_inst.departure_at <= p_now then raise exception 'NOT_CANCELLABLE'; end if;
  select * into v_pol from public.policy_settings where id = 1;
  v_hours := extract(epoch from (v_inst.departure_at - p_now)) / 3600.0;
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp_bal from public.ledger_entries
    where booking_id = p_booking and account = 'driver_payable';
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee_bal from public.ledger_entries
    where booking_id = p_booking and account = 'platform_fees';
  v_paid := v_b.seat_price_kobo - v_b.subsidy_kobo;

  if v_b.status = 'requested' then
    -- Not yet accepted by the driver: everything comes back.
    v_tier := 'full';
    v_dp := v_dp_bal;
    v_fee := v_fee_bal;
  else
    if v_hours >= v_pol.passenger_full_refund_hours then v_tier := 'full'; v_dp := v_paid;
    elsif v_hours >= v_pol.passenger_half_refund_hours then
      v_tier := 'half'; v_dp := (v_paid * v_pol.passenger_half_refund_pct) / 100; -- integer division floors
    else v_tier := 'none'; v_dp := 0;
    end if;
    v_dp := least(v_dp, v_dp_bal);
  end if;

  perform public._refund_booking(p_booking, v_inst.driver_id, v_dp, v_fee);
  update public.bookings set status = 'cancelled_by_passenger', cancelled_at = p_now, cancel_refund_tier = v_tier
    where id = p_booking;
  return jsonb_build_object('refund_kobo', v_dp + v_fee, 'tier', v_tier, 'driver_id', v_inst.driver_id,
                            'departure_at', v_inst.departure_at);
end;
$$;

-- ---------- release ----------

-- Redefined from 20261220000010_settlement.sql. A subsidised booking is due even when nothing sits in driver_payable
-- (a ₦0 booking): release_booking then posts the company share, or marks it released with nothing to move.
create or replace function public.due_releases(p_now timestamptz) returns setof uuid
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
    and (b.subsidy_kobo > 0
         or (select coalesce(sum(l.credit_kobo - l.debit_kobo), 0) from public.ledger_entries l
             where l.booking_id = b.id and l.account = 'driver_payable') > 0)
  order by b.id;
$$;

-- Redefined from 20261220000015_final_fixes.sql. Moves the booking's whole driver_payable balance to driver_available,
-- then, for a subsidised booking, posts the company share (_subsidy_share) to driver_available: prepaid companies pay from
-- company_prepaid (any shortfall below 0 goes to company_receivable), invoice companies are billed via company_receivable.
-- Returns the total credited to the driver; 0 when already released, disputed, not in a releasable status, the instance is
-- not finished or not yet past release_after_minutes, or nothing is due. A subsidised booking with nothing due is still
-- marked released so it leaves the queue. The booking row lock makes a second call a no-op; the company row lock
-- serialises the prepaid balance with booking holds.
create or replace function public.release_booking(p_booking uuid, p_now timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_inst record;
  v_after int;
  v_driver uuid;
  v_bal bigint;
  v_share bigint;
  v_mode text;
  v_prepaid bigint;
  v_from_prepaid bigint := 0;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.released_at is not null or v_b.disputed_at is not null
     or v_b.status not in ('completed', 'no_show', 'cancelled_by_passenger') then
    return 0;
  end if;
  select i.status, coalesce(i.ended_at, i.cancelled_at) as finished_at, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
  select release_after_minutes into v_after from public.policy_settings where id = 1;
  if v_inst.status not in ('completed', 'cancelled') or v_inst.finished_at is null
     or v_inst.finished_at + make_interval(mins => v_after) > p_now then
    return 0;
  end if;
  v_driver := v_inst.driver_id;
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_bal from public.ledger_entries
    where booking_id = p_booking and account = 'driver_payable';
  v_share := public._subsidy_share(v_b.status, v_b.seat_price_kobo, v_b.subsidy_kobo, v_bal, v_b.cancel_refund_tier);
  if v_bal <= 0 and v_share <= 0 then
    if v_b.subsidy_kobo > 0 then
      update public.bookings set released_at = p_now where id = p_booking;
    end if;
    return 0;
  end if;

  if v_bal > 0 then
    insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
      values (v_txn, 'driver_payable', v_driver, p_booking, v_b.payment_id, v_bal);
    insert into public.ledger_entries (txn_id, account, driver_id, booking_id, credit_kobo)
      values (v_txn, 'driver_available', v_driver, p_booking, v_bal);
  else
    v_bal := 0;
  end if;

  if v_share > 0 then
    select billing_mode into v_mode from public.companies where id = v_b.company_id for update;
    if v_mode = 'prepaid' then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_prepaid from public.ledger_entries
        where account = 'company_prepaid' and company_id = v_b.company_id;
      v_from_prepaid := least(v_share, greatest(v_prepaid, 0));
      if v_from_prepaid > 0 then
        insert into public.ledger_entries (txn_id, account, company_id, booking_id, debit_kobo)
          values (v_txn, 'company_prepaid', v_b.company_id, p_booking, v_from_prepaid);
      end if;
    end if;
    if v_share - v_from_prepaid > 0 then
      insert into public.ledger_entries (txn_id, account, company_id, booking_id, debit_kobo)
        values (v_txn, 'company_receivable', v_b.company_id, p_booking, v_share - v_from_prepaid);
    end if;
    insert into public.ledger_entries (txn_id, account, driver_id, booking_id, credit_kobo)
      values (v_txn, 'driver_available', v_driver, p_booking, v_share);
  end if;

  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  update public.bookings set released_at = p_now, subsidy_released_kobo = v_share where id = p_booking;
  return v_bal + v_share;
end;
$$;
revoke all on function public.release_booking(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.release_booking(uuid, timestamptz) to service_role;

-- ---------- resolve_dispute ----------
-- Redefined from 20261220000014_admin_fixes.sql. After release, a refund takes the whole released seat back from
-- driver_available: the company's share goes back to the company account(s) it was paid from (company_receivable first,
-- then company_prepaid, per this booking's ledger rows), the rest to the passenger through refund_payable. refund_all also
-- refunds the fee as before. Before release the company has paid nothing, so only the passenger part is refunded.

create or replace function public.resolve_dispute(p_booking uuid, p_admin uuid, p_outcome text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_seat bigint := 0;
  v_fee bigint := 0;
  v_co_rec bigint := 0;
  v_co_pre bigint := 0;
  v_passenger bigint := 0;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_outcome is null or p_outcome not in ('release', 'refund_seat', 'refund_all') then raise exception 'BAD_OUTCOME'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.disputed_at is null then raise exception 'NOT_DISPUTED'; end if;
  select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = v_b.trip_instance_id;

  if p_outcome <> 'release' then
    if v_b.released_at is null then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_seat from public.ledger_entries
        where booking_id = p_booking and account = 'driver_payable';
    else
      -- What was released to the driver for this booking and is still counted as theirs.
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_seat from public.ledger_entries
        where booking_id = p_booking and driver_id = v_driver and account = 'driver_available';
    end if;
    if v_seat < 0 then v_seat := 0; end if;
    if v_b.released_at is not null and v_b.company_id is not null then
      -- What the company paid for this booking and has not had back.
      select coalesce(sum(debit_kobo - credit_kobo), 0) into v_co_rec from public.ledger_entries
        where booking_id = p_booking and account = 'company_receivable';
      select coalesce(sum(debit_kobo - credit_kobo), 0) into v_co_pre from public.ledger_entries
        where booking_id = p_booking and account = 'company_prepaid';
      v_co_rec := least(greatest(v_co_rec, 0), v_seat);
      v_co_pre := least(greatest(v_co_pre, 0), v_seat - v_co_rec);
    end if;
    v_passenger := v_seat - v_co_rec - v_co_pre;
    if p_outcome = 'refund_all' then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
        where booking_id = p_booking and account = 'platform_fees';
      if v_fee < 0 then v_fee := 0; end if;
    end if;
    if v_seat + v_fee > 0 then
      if v_seat > 0 then
        insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
          values (v_txn, case when v_b.released_at is null then 'driver_payable' else 'driver_available' end,
                  v_driver, p_booking, v_b.payment_id, v_seat);
      end if;
      if v_fee > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, debit_kobo)
          values (v_txn, 'platform_fees', p_booking, v_b.payment_id, v_fee);
      end if;
      if v_passenger + v_fee > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
          values (v_txn, 'refund_payable', p_booking, v_b.payment_id, v_passenger + v_fee);
      end if;
      if v_co_rec > 0 then
        insert into public.ledger_entries (txn_id, account, company_id, booking_id, credit_kobo)
          values (v_txn, 'company_receivable', v_b.company_id, p_booking, v_co_rec);
      end if;
      if v_co_pre > 0 then
        insert into public.ledger_entries (txn_id, account, company_id, booking_id, credit_kobo)
          values (v_txn, 'company_prepaid', v_b.company_id, p_booking, v_co_pre);
      end if;
      select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
        from public.ledger_entries where txn_id = v_txn;
      if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    end if;
  end if;

  update public.bookings
    set disputed_at = null, dispute_outcome = p_outcome, dispute_resolved_at = p_now,
        released_at = case when p_outcome <> 'release' and released_at is null then p_now else released_at end
    where id = p_booking;
  update public.reports
    set status = 'resolved', resolution = 'dispute:' || p_outcome, resolved_by = p_admin, resolved_at = p_now
    where booking_id = p_booking and is_dispute and status = 'open';
  insert into public.admin_audit_log (admin_id, action, target_id, details)
    values (p_admin, 'dispute_resolved', p_booking,
            jsonb_build_object('outcome', p_outcome, 'seat_refunded_kobo', v_passenger, 'fee_refunded_kobo', v_fee,
                               'company_refunded_kobo', v_co_rec + v_co_pre));
end;
$$;

-- ---------- driver earnings ----------
-- Redefined from 20261220000011_settlement_fixes.sql. pending also counts the company share each earned, unreleased
-- booking will get at release, so the driver sees the full seat price (drivers are not told a ride was subsidised).
create or replace function public.driver_earnings_totals(p_driver uuid)
returns table (pending_kobo bigint, available_kobo bigint, paid_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(x.kept + public._subsidy_share(x.status, x.seat_price_kobo, x.subsidy_kobo, x.kept, x.cancel_refund_tier))
      from (select b.status, b.seat_price_kobo, b.subsidy_kobo, b.cancel_refund_tier,
                   coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
                             where l.booking_id = b.id and l.driver_id = p_driver and l.account = 'driver_payable'), 0)::bigint as kept
            from public.bookings b
            join public.trip_instances i on i.id = b.trip_instance_id
            join public.trips t on t.id = i.trip_id
            where t.driver_id = p_driver and b.released_at is null
              and b.status in ('completed', 'no_show', 'cancelled_by_passenger')) x), 0)::bigint,
    public.driver_available_balance(p_driver),
    coalesce((select sum(p.amount_kobo) from public.payouts p where p.driver_id = p_driver and p.status = 'paid'), 0)::bigint;
$$;

-- create or replace keeps grants; restated for the redefined functions.
revoke all on function public.cancel_booking_passenger(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.cancel_booking_passenger(uuid, uuid, timestamptz) to service_role;
revoke all on function public.due_releases(timestamptz) from public, anon, authenticated;
grant execute on function public.due_releases(timestamptz) to service_role;
revoke all on function public.resolve_dispute(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.resolve_dispute(uuid, uuid, text, timestamptz) to service_role;
revoke all on function public.driver_earnings_totals(uuid) from public, anon, authenticated;
grant execute on function public.driver_earnings_totals(uuid) to service_role;
