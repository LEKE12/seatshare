-- Phase 4 task 4: company subsidy at booking. Rules and caps, prepaid reservation, ₦0 bookings.
-- The passenger pays seat − subsidy (+ fee); driver_payable holds what the passenger paid. The company's share is posted at
-- release (Task 5).

-- ---------- schema ----------

-- Company ledger accounts (needed here so company_prepaid_available can read the prepaid balance; Task 5 posts to them).
alter table public.ledger_entries add column company_id uuid references public.companies on delete restrict;
alter table public.ledger_entries drop constraint ledger_entries_account_check;
alter table public.ledger_entries add constraint ledger_entries_account_check check (account in (
  'paystack_cash', 'driver_payable', 'driver_available', 'transfers_in_transit', 'platform_fees', 'refund_payable',
  'company_prepaid', 'company_receivable'));
alter table public.ledger_entries add constraint ledger_entries_company_required check (
  company_id is not null or account not in ('company_prepaid', 'company_receivable'));
create index ledger_entries_company_idx on public.ledger_entries (company_id) where company_id is not null;

alter table public.bookings
  add column subsidy_kobo bigint not null default 0,
  add column company_id uuid references public.companies on delete restrict,
  add constraint bookings_subsidy_range check (subsidy_kobo >= 0 and subsidy_kobo <= seat_price_kobo),
  add constraint bookings_subsidy_company check (subsidy_kobo = 0 or company_id is not null);
create index bookings_company_idx on public.bookings (company_id, passenger_id) where company_id is not null;

-- A ₦0 payment (fully subsidised) never goes to a provider: it is recorded with provider 'none'.
alter table public.payments drop constraint payments_amount_kobo_check;
alter table public.payments add constraint payments_amount_kobo_check check (amount_kobo >= 0);
alter table public.payments add constraint payments_free_provider check ((amount_kobo = 0) = (provider = 'none'));

-- ---------- subsidy helpers ----------

-- The most a rule pays toward one seat. Mirrors subsidyFor in src/features/companies/subsidy.ts.
create function public._subsidy_max(
  p_rule public.company_subsidy_rules, p_seat bigint, p_isodow int, p_pickup_place text, p_dropoff_place text
) returns bigint
language sql immutable security definer set search_path = '' as $$
  select case
    when p_rule.allowed_days is not null and not (p_isodow = any (p_rule.allowed_days)) then 0
    when p_rule.allowed_place_ids is not null
         and not (p_pickup_place = any (p_rule.allowed_place_ids) and p_dropoff_place = any (p_rule.allowed_place_ids)) then 0
    when p_rule.kind = 'fixed' then least(coalesce(p_rule.amount_kobo, 0), p_seat)
    when p_rule.kind = 'percent' then (p_seat * coalesce(p_rule.percent, 0)) / 100
    when p_rule.kind = 'full' then p_seat
    else 0
  end::bigint;
$$;
revoke all on function public._subsidy_max(public.company_subsidy_rules, bigint, int, text, text) from public, anon, authenticated;
grant execute on function public._subsidy_max(public.company_subsidy_rules, bigint, int, text, text) to service_role;

-- The one rule for "the company will be charged this booking's subsidy": live bookings (a pending hold only while it is live
-- at p_now), completed, no_show, and not_boarded (an unanswered "did you ride?" becomes completed and is charged; it only turns
-- refund_due if the passenger says they did not ride). Passenger-cancelled, declined, expired, refunded, driver-cancelled and
-- failed bookings are not charged. Both the monthly cap and the prepaid reservation use it, so they cannot drift apart.
create function public._subsidy_charged(p_status text, p_hold_expires_at timestamptz, p_now timestamptz) returns boolean
language sql immutable security definer set search_path = '' as $$
  select p_status in ('requested', 'confirmed', 'boarded', 'not_boarded', 'completed', 'no_show')
      or (p_status = 'pending_payment' and p_hold_expires_at > p_now);
$$;
revoke all on function public._subsidy_charged(text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public._subsidy_charged(text, timestamptz, timestamptz) to service_role;

-- Subsidy charged to the company for a staff member's rides departing in a Lagos month ('YYYY-MM'), released or not.
create function public.company_subsidy_used_at(p_company uuid, p_user uuid, p_month text, p_now timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(b.subsidy_kobo), 0)::bigint
  from public.bookings b join public.trip_instances i on i.id = b.trip_instance_id
  where b.company_id = p_company and b.passenger_id = p_user and b.subsidy_kobo > 0
    and public._subsidy_charged(b.status, b.hold_expires_at, p_now)
    and to_char(i.departure_at at time zone 'Africa/Lagos', 'YYYY-MM') = p_month;
$$;
create function public.company_subsidy_used(p_company uuid, p_user uuid, p_month text) returns bigint
language sql stable security definer set search_path = '' as $$
  select public.company_subsidy_used_at(p_company, p_user, p_month, now());
$$;

-- Prepaid balance not yet promised to bookings: the company_prepaid balance minus the subsidy of bookings that will still
-- draw on it at release (charged per _subsidy_charged and not yet released).
create function public.company_prepaid_available_at(p_company uuid, p_now timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select (
    coalesce((select sum(credit_kobo - debit_kobo) from public.ledger_entries
              where account = 'company_prepaid' and company_id = p_company), 0)
    - coalesce((select sum(b.subsidy_kobo) from public.bookings b
                where b.company_id = p_company and b.subsidy_kobo > 0 and b.released_at is null
                  and public._subsidy_charged(b.status, b.hold_expires_at, p_now)), 0)
  )::bigint;
$$;
create function public.company_prepaid_available(p_company uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select public.company_prepaid_available_at(p_company, now());
$$;

revoke all on function public.company_subsidy_used_at(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.company_subsidy_used(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.company_prepaid_available_at(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.company_prepaid_available(uuid) from public, anon, authenticated;
grant execute on function public.company_subsidy_used_at(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.company_subsidy_used(uuid, uuid, text) to service_role;
grant execute on function public.company_prepaid_available_at(uuid, timestamptz) to service_role;
grant execute on function public.company_prepaid_available(uuid) to service_role;

-- Does a booking's subsidy still fit now (membership, rule, cap, prepaid)? Used when a lapsed hold is paid late: the subsidy
-- it reserved was released when the hold lapsed. Locks the company row. The booking itself must not count as live.
create function public._subsidy_still_fits(p_booking uuid, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_co public.companies;
  v_rule public.company_subsidy_rules;
  v_pu text;
  v_do text;
  v_month text;
begin
  select b.subsidy_kobo, b.seat_price_kobo, b.company_id, b.passenger_id, b.pickup_position, b.dropoff_position,
         i.departure_at, t.id as trip_id, t.driver_id, t.visibility, t.company_id as trip_company
    into v
    from public.bookings b join public.trip_instances i on i.id = b.trip_instance_id join public.trips t on t.id = i.trip_id
    where b.id = p_booking;
  if not found then return false; end if;
  if v.subsidy_kobo = 0 then return true; end if;
  if v.company_id is null then return false; end if;
  select * into v_co from public.companies where id = v.company_id for update;
  perform 1 from public.company_members
    where company_id = v.company_id and user_id = v.passenger_id and status = 'active' for share;
  if not found then return false; end if;
  if v.visibility not in ('group', 'both') or v.trip_company is distinct from v.company_id
     or not public._is_company_member(v.passenger_id, v.company_id) or not public._is_company_member(v.driver_id, v.company_id) then
    return false;
  end if;
  select * into v_rule from public.company_subsidy_rules where company_id = v.company_id;
  select place_id into v_pu from public.trip_stops where trip_id = v.trip_id and position = v.pickup_position;
  select place_id into v_do from public.trip_stops where trip_id = v.trip_id and position = v.dropoff_position;
  if v.subsidy_kobo > public._subsidy_max(v_rule, v.seat_price_kobo,
       extract(isodow from v.departure_at at time zone 'Africa/Lagos')::int, v_pu, v_do) then
    return false;
  end if;
  v_month := to_char(v.departure_at at time zone 'Africa/Lagos', 'YYYY-MM');
  if v_rule.monthly_cap_kobo is not null
     and public.company_subsidy_used_at(v.company_id, v.passenger_id, v_month, p_now) + v.subsidy_kobo > v_rule.monthly_cap_kobo then
    return false;
  end if;
  if v_co.billing_mode = 'prepaid' and public.company_prepaid_available_at(v.company_id, p_now) < v.subsidy_kobo then
    return false;
  end if;
  return true;
end;
$$;
revoke all on function public._subsidy_still_fits(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._subsidy_still_fits(uuid, timestamptz) to service_role;

-- ---------- create_booking_hold ----------
-- Redefined from 20261230000003_group_trips.sql. Items carry subsidy_kobo. A subsidy is only allowed on a group/both trip of
-- the passenger's own company (driver still a member). The company row is locked, then the rule, the monthly cap and (prepaid)
-- the available balance are re-checked: SUBSIDY_CHANGED when they no longer allow it. Payment = Σ(seat − subsidy + fee);
-- a ₦0 total must use provider 'none' (and only a ₦0 total may).

create or replace function public.create_booking_hold(
  p_reference text, p_passenger uuid, p_provider text, p_now timestamptz, p_hold_minutes int, p_items jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid;
  v_total bigint := 0;
  v_fee bigint;
  v_item record;
  v_inst record;
  v_live int;
  v_member boolean;
  v_fees jsonb := '{}'::jsonb;
  v_subs jsonb := '{}'::jsonb;
  v_cos jsonb := '{}'::jsonb;
  v_company uuid;
  v_co public.companies;
  v_rule public.company_subsidy_rules;
  v_months jsonb := '{}'::jsonb;
  v_month text;
  v_month_row record;
  v_new_subsidy bigint := 0;
  v_pu text;
  v_do text;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID';
  end if;
  if p_hold_minutes is null or p_hold_minutes <= 0 then
    raise exception 'INVALID';
  end if;

  -- Lock all instances in a fixed order so concurrent multi-day holds cannot deadlock.
  perform 1 from public.trip_instances
    where id in (select (x ->> 'instance_id')::uuid from jsonb_array_elements(p_items) x)
    order by id for update;

  -- A subsidised hold locks the passenger's company row (after the instances), so concurrent holds by staff of the same
  -- company cannot over-commit the prepaid balance or a monthly cap; and their membership row, so a removal waits.
  if exists (select 1 from jsonb_array_elements(p_items) x where coalesce((x ->> 'subsidy_kobo')::bigint, 0) <> 0) then
    select company_id into v_company from public.company_members where user_id = p_passenger and status = 'active';
    if v_company is null then raise exception 'SUBSIDY_CHANGED'; end if;
    select * into v_co from public.companies where id = v_company for update;
    perform 1 from public.company_members
      where company_id = v_company and user_id = p_passenger and status = 'active' for share;
    if not found then raise exception 'SUBSIDY_CHANGED'; end if;
    select * into v_rule from public.company_subsidy_rules where company_id = v_company;
  end if;

  for v_item in
    select (x ->> 'instance_id')::uuid as instance_id,
           (x ->> 'pickup_position')::int as pickup_position,
           (x ->> 'dropoff_position')::int as dropoff_position,
           (x ->> 'segment_m')::int as segment_m,
           (x ->> 'seat_price_kobo')::bigint as seat_price_kobo,
           (x ->> 'booking_fee_kobo')::bigint as booking_fee_kobo,
           coalesce((x ->> 'subsidy_kobo')::bigint, 0) as subsidy_kobo
    from jsonb_array_elements(p_items) x order by 1
  loop
    if v_item.subsidy_kobo < 0 or v_item.subsidy_kobo > v_item.seat_price_kobo then raise exception 'INVALID'; end if;
    select i.id, i.status, i.departure_at, i.seats_offered, t.id as trip_id, t.booking_mode, t.visibility, t.company_id, t.driver_id
      into v_inst
      from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_item.instance_id;
    if not found or v_inst.status <> 'scheduled' then raise exception 'UNAVAILABLE'; end if;
    -- The company audience needs the driver to still be a member too.
    v_member := public._is_company_member(p_passenger, v_inst.company_id) and public._is_company_member(v_inst.driver_id, v_inst.company_id);
    if v_inst.visibility = 'group' and not v_member then raise exception 'NOT_AVAILABLE'; end if;
    if v_inst.departure_at <= p_now then raise exception 'DEPARTED'; end if;
    if v_inst.booking_mode = 'approve' and v_inst.departure_at - interval '15 minutes' <= p_now then raise exception 'TOO_CLOSE'; end if;
    if exists (
      select 1 from public.bookings b
      where b.trip_instance_id = v_item.instance_id and b.passenger_id = p_passenger
        and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
    ) then raise exception 'ALREADY_BOOKED'; end if;
    select count(*)::int into v_live from public.bookings b
      where b.trip_instance_id = v_item.instance_id
        and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now));
    if v_live >= v_inst.seats_offered then raise exception 'FULL'; end if;

    v_fee := case when v_member and v_inst.visibility in ('group', 'both') then 0 else v_item.booking_fee_kobo end;

    if v_item.subsidy_kobo > 0 then
      if not (v_member and v_inst.visibility in ('group', 'both') and v_inst.company_id = v_company) then
        raise exception 'SUBSIDY_CHANGED';
      end if;
      select place_id into v_pu from public.trip_stops where trip_id = v_inst.trip_id and position = v_item.pickup_position;
      select place_id into v_do from public.trip_stops where trip_id = v_inst.trip_id and position = v_item.dropoff_position;
      if v_item.subsidy_kobo > public._subsidy_max(v_rule, v_item.seat_price_kobo,
           extract(isodow from v_inst.departure_at at time zone 'Africa/Lagos')::int, v_pu, v_do) then
        raise exception 'SUBSIDY_CHANGED';
      end if;
      v_month := to_char(v_inst.departure_at at time zone 'Africa/Lagos', 'YYYY-MM');
      v_months := v_months || jsonb_build_object(v_month, coalesce((v_months ->> v_month)::bigint, 0) + v_item.subsidy_kobo);
      v_new_subsidy := v_new_subsidy + v_item.subsidy_kobo;
    end if;

    v_fees := v_fees || jsonb_build_object(v_item.instance_id::text, v_fee);
    v_subs := v_subs || jsonb_build_object(v_item.instance_id::text, v_item.subsidy_kobo);
    if v_member and v_inst.visibility in ('group', 'both') then
      v_cos := v_cos || jsonb_build_object(v_item.instance_id::text, v_inst.company_id);
    end if;
    v_total := v_total + v_item.seat_price_kobo - v_item.subsidy_kobo + v_fee;
  end loop;

  if v_new_subsidy > 0 then
    if v_rule.monthly_cap_kobo is not null then
      for v_month_row in select key, value::bigint as amount from jsonb_each_text(v_months) loop
        if public.company_subsidy_used_at(v_company, p_passenger, v_month_row.key, p_now) + v_month_row.amount > v_rule.monthly_cap_kobo then
          raise exception 'SUBSIDY_CHANGED';
        end if;
      end loop;
    end if;
    if v_co.billing_mode = 'prepaid' and public.company_prepaid_available_at(v_company, p_now) < v_new_subsidy then
      raise exception 'SUBSIDY_CHANGED';
    end if;
  end if;

  if (v_total = 0) <> (p_provider = 'none') then raise exception 'INVALID'; end if;

  insert into public.payments (reference, passenger_id, amount_kobo, provider)
    values (p_reference, p_passenger, v_total, p_provider) returning id into v_payment;

  -- An expired pending hold from the same passenger no longer counts as live; mark it so the unique index lets the new hold in.
  update public.bookings set status = 'expired'
    where passenger_id = p_passenger and status = 'pending_payment' and hold_expires_at <= p_now
      and trip_instance_id in (select (x ->> 'instance_id')::uuid from jsonb_array_elements(p_items) x);

  insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position,
                               segment_m, seat_price_kobo, booking_fee_kobo, hold_expires_at, subsidy_kobo, company_id)
    select v_payment, (x ->> 'instance_id')::uuid, p_passenger, (x ->> 'pickup_position')::int,
           (x ->> 'dropoff_position')::int, (x ->> 'segment_m')::int, (x ->> 'seat_price_kobo')::bigint,
           (v_fees ->> (x ->> 'instance_id'))::bigint, p_now + make_interval(mins => p_hold_minutes),
           (v_subs ->> (x ->> 'instance_id'))::bigint, (v_cos ->> (x ->> 'instance_id'))::uuid
    from jsonb_array_elements(p_items) x;
  return v_payment;
end;
$$;
revoke all on function public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb) from public, anon, authenticated;
grant execute on function public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb) to service_role;

-- ---------- seat grant (shared by confirm_payment and confirm_free_booking) ----------
-- The caller holds the instance lock. _grantable: may this paid (or free) hold get its seat now? A seat is only ever granted on
-- a scheduled instance that has not departed (a driver cancel or departure voids the hold); an approve-mode request needs time
-- for the driver to answer. A live hold keeps its seat. A lapsed one gets it only if the passenger has no other live booking
-- there, a seat is free, and (subsidised) the subsidy it released still fits.
create function public._grantable(p_booking uuid, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings;
  v_inst record;
  v_ok boolean;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found then return false; end if;
  select i.status, i.departure_at, i.seats_offered, t.booking_mode into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
  if v_inst.status <> 'scheduled' or v_inst.departure_at <= p_now
     or (v_inst.booking_mode = 'approve' and v_inst.departure_at - interval '15 minutes' <= p_now) then
    return false;
  end if;
  if v_b.status = 'pending_payment' and v_b.hold_expires_at > p_now then return true; end if;
  v_ok := not exists (
      select 1 from public.bookings o
      where o.trip_instance_id = v_b.trip_instance_id and o.passenger_id = v_b.passenger_id and o.id <> v_b.id
        and (o.status in ('requested', 'confirmed', 'boarded') or (o.status = 'pending_payment' and o.hold_expires_at > p_now))
    )
    and (
      select count(*) from public.bookings o
      where o.trip_instance_id = v_b.trip_instance_id and o.id <> v_b.id
        and (o.status in ('requested', 'confirmed', 'boarded') or (o.status = 'pending_payment' and o.hold_expires_at > p_now))
    ) < v_inst.seats_offered;
  -- The lapsed hold released its subsidy reservation: it must still fit to keep the price the passenger paid.
  if v_ok and v_b.subsidy_kobo > 0 then
    v_ok := public._subsidy_still_fits(v_b.id, p_now);
  end if;
  return v_ok;
end;
$$;

-- _grant_seat: gives a grantable hold its seat. Approve-mode trips get a request (expiring after the policy window, at the
-- latest 15 minutes before departure); instant trips are confirmed with a boarding code. Returns 'requested' or 'confirmed'.
create function public._grant_seat(p_booking uuid, p_now timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings;
  v_inst record;
  v_expiry_minutes int;
begin
  select * into v_b from public.bookings where id = p_booking;
  select i.departure_at, t.booking_mode into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
  -- A lapsed pending hold of the same passenger on this instance would trip the live-booking unique index.
  update public.bookings set status = 'expired'
    where trip_instance_id = v_b.trip_instance_id and passenger_id = v_b.passenger_id
      and id <> v_b.id and status = 'pending_payment' and hold_expires_at <= p_now;
  if v_inst.booking_mode = 'approve' then
    select request_expiry_minutes into v_expiry_minutes from public.policy_settings where id = 1;
    update public.bookings set status = 'requested',
      request_expires_at = least(p_now + make_interval(mins => v_expiry_minutes), v_inst.departure_at - interval '15 minutes')
      where id = v_b.id;
    return 'requested';
  end if;
  update public.bookings set status = 'confirmed' where id = v_b.id;
  perform public._assign_boarding_code(v_b.id);
  return 'confirmed';
end;
$$;
revoke all on function public._grantable(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public._grant_seat(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._grantable(uuid, timestamptz) to service_role;
grant execute on function public._grant_seat(uuid, timestamptz) to service_role;

-- ---------- confirm_payment ----------
-- Redefined from 20261220000006_request_cutoff.sql. driver_payable is credited seat − subsidy (what the passenger paid for the
-- seat); a refund_due booking refunds seat − subsidy + fee. A lapsed subsidised hold paid late keeps its seat only if the
-- subsidy still fits (membership, rule, cap, prepaid). ₦0 payments are confirmed by confirm_free_booking, never here.

create or replace function public.confirm_payment(p_reference text, p_paid_amount_kobo bigint, p_now timestamptz)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
  v_b record;
  v_inst record;
  v_txn uuid := gen_random_uuid();
  v_ok boolean;
  v_n_confirmed int := 0;
  v_n_refund int := 0;
  v_debits bigint;
  v_credits bigint;
  v_paid bigint;
begin
  select * into v_pay from public.payments where reference = p_reference for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_pay.provider = 'none' then return 'already_processed'; end if;
  -- Captured money must always be in the ledger: a payment that failed earlier but is now reported paid
  -- (e.g. the charge start timed out) is recorded once as refundable; failure_reason marks it as posted.
  if v_pay.status = 'failed' and v_pay.failure_reason is distinct from 'amount_mismatch'
     and v_pay.failure_reason is distinct from 'paid_after_failure' and p_paid_amount_kobo > 0 then
    update public.payments set failure_reason = 'paid_after_failure', paid_at = p_now where id = v_pay.id;
    insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo) values (v_txn, 'paystack_cash', v_pay.id, p_paid_amount_kobo);
    insert into public.ledger_entries (txn_id, account, payment_id, credit_kobo) values (v_txn, 'refund_payable', v_pay.id, p_paid_amount_kobo);
    select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits from public.ledger_entries where txn_id = v_txn;
    if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    return 'refund_due';
  end if;
  if v_pay.status <> 'initialized' then return 'already_processed'; end if;

  if p_paid_amount_kobo is distinct from v_pay.amount_kobo then
    update public.payments set status = 'failed', failure_reason = 'amount_mismatch', paid_at = p_now where id = v_pay.id;
    update public.bookings set status = 'payment_failed'
      where payment_id = v_pay.id and status in ('pending_payment', 'expired');
    if p_paid_amount_kobo > 0 then
      insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo) values (v_txn, 'paystack_cash', v_pay.id, p_paid_amount_kobo);
      insert into public.ledger_entries (txn_id, account, payment_id, credit_kobo) values (v_txn, 'refund_payable', v_pay.id, p_paid_amount_kobo);
      select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits from public.ledger_entries where txn_id = v_txn;
      if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    end if;
    return 'failed';
  end if;

  update public.payments set status = 'success', paid_at = p_now where id = v_pay.id;

  -- Lock the instances in a fixed order, as create_booking_hold does.
  perform 1 from public.trip_instances
    where id in (select trip_instance_id from public.bookings where payment_id = v_pay.id and status in ('pending_payment', 'expired'))
    order by id for update;

  insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo)
    values (v_txn, 'paystack_cash', v_pay.id, v_pay.amount_kobo);

  for v_b in
    select * from public.bookings where payment_id = v_pay.id and status in ('pending_payment', 'expired')
    order by trip_instance_id
  loop
    select t.driver_id into v_inst
      from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
    v_ok := public._grantable(v_b.id, p_now);
    v_paid := v_b.seat_price_kobo - v_b.subsidy_kobo;
    if v_ok then
      perform public._grant_seat(v_b.id, p_now);
      if v_paid > 0 then
        insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, credit_kobo)
          values (v_txn, 'driver_payable', v_inst.driver_id, v_b.id, v_pay.id, v_paid);
      end if;
      if v_b.booking_fee_kobo > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
          values (v_txn, 'platform_fees', v_b.id, v_pay.id, v_b.booking_fee_kobo);
      end if;
      v_n_confirmed := v_n_confirmed + 1;
    else
      update public.bookings set status = 'refund_due' where id = v_b.id;
      if v_paid + v_b.booking_fee_kobo > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
          values (v_txn, 'refund_payable', v_b.id, v_pay.id, v_paid + v_b.booking_fee_kobo);
      end if;
      v_n_refund := v_n_refund + 1;
    end if;
  end loop;

  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits or v_debits <> v_pay.amount_kobo then
    raise exception 'LEDGER_UNBALANCED';
  end if;

  if v_n_refund = 0 then return 'confirmed'; end if;
  if v_n_confirmed = 0 then return 'refund_due'; end if;
  return 'partially_refund_due';
end;
$$;
revoke all on function public.confirm_payment(text, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.confirm_payment(text, bigint, timestamptz) to service_role;

-- ---------- confirm_free_booking ----------
-- A ₦0 (fully subsidised) hold: no provider, no money, no ledger rows. Same seat, status, boarding-code and request-expiry
-- rules as confirm_payment. Any booking that can no longer be granted fails the whole call (UNAVAILABLE) so nothing is half done;
-- the caller then marks the payment failed. Returns 'confirmed' or 'requested' (approve-mode trips).

create function public.confirm_free_booking(p_payment uuid, p_now timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
  v_b record;
  v_n int := 0;
  v_requested boolean := false;
begin
  select * into v_pay from public.payments where id = p_payment for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_pay.provider <> 'none' or v_pay.amount_kobo <> 0 then raise exception 'NOT_FREE'; end if;
  if v_pay.status = 'success' then
    return case when exists (select 1 from public.bookings where payment_id = v_pay.id and status = 'requested')
                then 'requested' else 'confirmed' end;
  end if;
  if v_pay.status <> 'initialized' then raise exception 'UNAVAILABLE'; end if;

  -- Lock the instances in a fixed order, as create_booking_hold does.
  perform 1 from public.trip_instances
    where id in (select trip_instance_id from public.bookings where payment_id = v_pay.id and status in ('pending_payment', 'expired'))
    order by id for update;

  for v_b in
    select id from public.bookings where payment_id = v_pay.id and status in ('pending_payment', 'expired')
    order by trip_instance_id
  loop
    if not public._grantable(v_b.id, p_now) then raise exception 'UNAVAILABLE'; end if;
    if public._grant_seat(v_b.id, p_now) = 'requested' then v_requested := true; end if;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'UNAVAILABLE'; end if;

  update public.payments set status = 'success', paid_at = p_now where id = v_pay.id;
  return case when v_requested then 'requested' else 'confirmed' end;
end;
$$;
revoke all on function public.confirm_free_booking(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.confirm_free_booking(uuid, timestamptz) to service_role;

-- ---------- cancel_booking_passenger ----------
-- Redefined from 20261220000015_final_fixes.sql. The refund tiers apply to what the passenger paid for the seat
-- (seat − subsidy), not the full seat. subsidy_kobo stays on the row for the company share at release.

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
  update public.bookings set status = 'cancelled_by_passenger', cancelled_at = p_now where id = p_booking;
  return jsonb_build_object('refund_kobo', v_dp + v_fee, 'tier', v_tier, 'driver_id', v_inst.driver_id,
                            'departure_at', v_inst.departure_at);
end;
$$;
