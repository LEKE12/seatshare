-- Phase 3 task 3: passenger and driver cancellations with refund tiers and driver strikes.
-- Every refund is one balanced ledger transaction in integer kobo, posted under row locks (instance first, then bookings).

create table public.driver_strikes (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles on delete restrict,
  instance_id uuid not null references public.trip_instances on delete restrict,
  tier text not null check (tier in ('strike', 'strike_and_fee')),
  created_at timestamptz not null default now()
);
create index driver_strikes_driver_idx on public.driver_strikes (driver_id, created_at desc);
alter table public.driver_strikes enable row level security;
revoke insert, update, delete, truncate on public.driver_strikes from anon, authenticated;
create policy driver_strikes_select on public.driver_strikes for select to authenticated
  using (driver_id = (select auth.uid()) or (select public.is_admin()));

-- Search: drivers with fewer recent strikes first, then by pickup time.
create or replace function public.search_trips(
  p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8,
  p_window_start timestamptz, p_window_end timestamptz, p_radius_m int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_women_drivers_only boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean
)
language sql stable security definer set search_path = '' as $$
  with origin as (select extensions.st_setsrid(extensions.st_makepoint(p_from_lng, p_from_lat), 4326)::extensions.geography as g),
       dest as (select extensions.st_setsrid(extensions.st_makepoint(p_to_lng, p_to_lat), 4326)::extensions.geography as g)
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id
      and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
  ) live
  cross join lateral (
    select count(*)::int as n from public.driver_strikes ds
    where ds.driver_id = t.driver_id
      and ds.created_at > p_now - make_interval(days => (select ps.strike_window_days from public.policy_settings ps where ps.id = 1))
  ) strikes_30d
  cross join origin o
  cross join dest d
  cross join lateral (
    select s.* from public.trip_stops s
    where s.trip_id = t.id and extensions.st_dwithin(s.location, o.g, p_radius_m)
    order by extensions.st_distance(s.location, o.g), s.position limit 1
  ) pu
  cross join lateral (
    select s.* from public.trip_stops s
    where s.trip_id = t.id and s.position > pu.position and extensions.st_dwithin(s.location, d.g, p_radius_m)
    order by extensions.st_distance(s.location, d.g), s.position limit 1
  ) dr
  where i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.departure_at + make_interval(mins => pu.minutes_from_start) between p_window_start and p_window_end
    and i.seats_offered - live.n > 0
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false))
    and (not coalesce(p_women_drivers_only, false) or dp.gender = 'female')
  order by strikes_30d.n asc, 7, 1;
$$;
revoke all on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  to service_role;


-- Posts one balanced transaction refunding p_dp of the booking's driver share and p_fee of its booking fee.
create function public._refund_booking(p_booking uuid, p_driver uuid, p_dp bigint, p_fee bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  if p_dp < 0 or p_fee < 0 then raise exception 'INVALID'; end if;
  if p_dp + p_fee = 0 then return 0; end if;
  select payment_id into v_payment from public.bookings where id = p_booking;
  if p_dp > 0 then
    insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
      values (v_txn, 'driver_payable', p_driver, p_booking, v_payment, p_dp);
  end if;
  if p_fee > 0 then
    insert into public.ledger_entries (txn_id, account, booking_id, payment_id, debit_kobo)
      values (v_txn, 'platform_fees', p_booking, v_payment, p_fee);
  end if;
  insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
    values (v_txn, 'refund_payable', p_booking, v_payment, p_dp + p_fee);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  return p_dp + p_fee;
end;
$$;

-- Passenger cancels one booking. Returns {refund_kobo, tier, driver_id, departure_at}.
-- Errors: NOT_CANCELLABLE (not theirs, wrong status, instance not scheduled, or already cancelled).
create function public.cancel_booking_passenger(p_booking uuid, p_passenger uuid, p_now timestamptz) returns jsonb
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
  select * into v_pol from public.policy_settings where id = 1;
  v_hours := extract(epoch from (v_inst.departure_at - p_now)) / 3600.0;
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp_bal from public.ledger_entries
    where booking_id = p_booking and account = 'driver_payable';
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee_bal from public.ledger_entries
    where booking_id = p_booking and account = 'platform_fees';

  if v_b.status = 'requested' then
    -- Not yet accepted by the driver: everything comes back.
    v_tier := 'full';
    v_dp := v_dp_bal;
    v_fee := v_fee_bal;
  else
    if v_hours >= v_pol.passenger_full_refund_hours then v_tier := 'full'; v_dp := v_b.seat_price_kobo;
    elsif v_hours >= v_pol.passenger_half_refund_hours then
      v_tier := 'half'; v_dp := (v_b.seat_price_kobo * v_pol.passenger_half_refund_pct) / 100; -- integer division floors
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

-- Cancels one scheduled instance and refunds every passenger in full (their remaining driver share + fee).
-- p_penalties false (driver removed by an admin or anonymised): no strike, no late fee.
-- Returns null when the instance is not scheduled. Caller must have checked authority.
create function public._cancel_instance(p_instance uuid, p_now timestamptz, p_penalties boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_pol public.policy_settings;
  v_b record;
  v_dp bigint;
  v_fee bigint;
  v_got bigint;
  v_total bigint := 0;
  v_refunds jsonb := '[]'::jsonb;
  v_live int := 0;
  v_first_payment uuid;
  v_hours numeric;
  v_tier text := 'free';
  v_strike boolean := false;
  v_paused boolean := false;
  v_strikes int;
  v_txn uuid;
  v_debits bigint;
  v_credits bigint;
begin
  select i.id, i.status, i.departure_at, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = p_instance for update of i;
  if not found or v_inst.status <> 'scheduled' then return null; end if;
  select * into v_pol from public.policy_settings where id = 1;

  for v_b in
    select b.id, b.passenger_id, b.status, b.payment_id from public.bookings b
    where b.trip_instance_id = p_instance
      and b.status in ('requested', 'confirmed', 'boarded', 'cancelled_by_passenger')
    order by b.id for update
  loop
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
      where booking_id = v_b.id and account = 'driver_payable';
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
      where booking_id = v_b.id and account = 'platform_fees';
    if v_b.status = 'cancelled_by_passenger' then
      -- Only a passenger who was refunded less than they paid (half or nothing) gets the rest.
      if v_dp <= 0 then continue; end if;
    else
      v_live := v_live + 1;
      if v_first_payment is null then v_first_payment := v_b.payment_id; end if;
      update public.bookings set status = 'cancelled_by_driver', cancelled_at = p_now where id = v_b.id;
    end if;
    v_got := public._refund_booking(v_b.id, v_inst.driver_id, v_dp, v_fee);
    v_total := v_total + v_got;
    v_refunds := v_refunds || jsonb_build_object('booking_id', v_b.id, 'passenger_id', v_b.passenger_id, 'refund_kobo', v_got);
  end loop;

  -- A hold paid after the cancel must be refunded by confirm_payment, not confirmed.
  update public.bookings set status = 'expired'
    where trip_instance_id = p_instance and status = 'pending_payment';

  update public.trip_instances set status = 'cancelled', cancelled_at = p_now, cancel_reason = p_reason where id = p_instance;

  if p_penalties and v_live > 0 then
    v_hours := extract(epoch from (v_inst.departure_at - p_now)) / 3600.0;
    if v_hours >= v_pol.driver_strike_hours then v_tier := 'free';
    elsif v_hours >= v_pol.driver_fee_hours then v_tier := 'strike';
    else v_tier := 'strike_and_fee';
    end if;
    if v_tier <> 'free' then
      insert into public.driver_strikes (driver_id, instance_id, tier, created_at)
        values (v_inst.driver_id, p_instance, v_tier, p_now);
      v_strike := true;
      if v_tier = 'strike_and_fee' and v_pol.driver_late_cancel_fee_kobo > 0 then
        v_txn := gen_random_uuid();
        insert into public.ledger_entries (txn_id, account, driver_id, payment_id, debit_kobo)
          values (v_txn, 'driver_available', v_inst.driver_id, v_first_payment, v_pol.driver_late_cancel_fee_kobo);
        insert into public.ledger_entries (txn_id, account, payment_id, credit_kobo)
          values (v_txn, 'platform_fees', v_first_payment, v_pol.driver_late_cancel_fee_kobo);
        select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
          from public.ledger_entries where txn_id = v_txn;
        if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
      end if;
      select count(*)::int into v_strikes from public.driver_strikes
        where driver_id = v_inst.driver_id and created_at > p_now - make_interval(days => v_pol.strike_window_days);
      if v_strikes >= v_pol.strikes_to_pause then
        update public.profiles set status = 'paused' where id = v_inst.driver_id and status = 'active';
        v_paused := found;
      end if;
    end if;
  end if;

  return jsonb_build_object('refunded_kobo', v_total, 'tier', v_tier, 'strike', v_strike, 'paused', v_paused,
                            'driver_id', v_inst.driver_id, 'departure_at', v_inst.departure_at, 'refunds', v_refunds);
end;
$$;

-- Driver cancels one of their own scheduled instances. Errors: NOT_AVAILABLE.
create function public.cancel_instance_driver(p_instance uuid, p_driver uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not exists (
    select 1 from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = p_instance and t.driver_id = p_driver
  ) then raise exception 'NOT_AVAILABLE'; end if;
  v_result := public._cancel_instance(p_instance, p_now, true, 'driver');
  if v_result is null then raise exception 'NOT_AVAILABLE'; end if;
  return v_result;
end;
$$;

-- Stops a user's trips and cancels every future scheduled departure through the driver-cancel logic:
-- full refunds, no strike, no late fee. Returns the number of departures cancelled.
create or replace function public.stop_user_trips(p_user uuid, p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_i record;
  v_cancelled int := 0;
begin
  update public.trips set status = 'stopped' where driver_id = p_user and status <> 'stopped';
  for v_i in
    select i.id from public.trip_instances i join public.trips t on t.id = i.trip_id
    where t.driver_id = p_user and i.status = 'scheduled' and i.departure_at > p_now
    order by i.id
  loop
    if public._cancel_instance(v_i.id, p_now, false, 'driver_removed') is not null then
      v_cancelled := v_cancelled + 1;
    end if;
  end loop;
  return v_cancelled;
end;
$$;

revoke all on function public._refund_booking(uuid, uuid, bigint, bigint) from public, anon, authenticated;
revoke all on function public.cancel_booking_passenger(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public._cancel_instance(uuid, timestamptz, boolean, text) from public, anon, authenticated;
revoke all on function public.cancel_instance_driver(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._refund_booking(uuid, uuid, bigint, bigint) to service_role;
grant execute on function public.cancel_booking_passenger(uuid, uuid, timestamptz) to service_role;
grant execute on function public._cancel_instance(uuid, timestamptz, boolean, text) to service_role;
grant execute on function public.cancel_instance_driver(uuid, uuid, timestamptz) to service_role;
