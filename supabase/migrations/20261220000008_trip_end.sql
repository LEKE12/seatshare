-- Phase 3 task 6: pickup check-in, no-shows, drop-off, ending the trip, and the three timed jobs.
-- Lock order everywhere: instance first, then bookings (by id).

create table public.instance_stop_arrivals (
  instance_id uuid not null references public.trip_instances on delete cascade,
  position int not null,
  arrived_at timestamptz not null,
  lat float8 not null,
  lng float8 not null,
  primary key (instance_id, position)
);
alter table public.instance_stop_arrivals enable row level security;
revoke all on public.instance_stop_arrivals from anon, authenticated;

-- Driver checks in at a stop, within no_show_radius_m of it. Keeps the first arrival. Errors: NOT_YOURS, NOT_IN_PROGRESS, NO_STOP, TOO_FAR.
create function public.arrive_at_stop(
  p_instance uuid, p_driver uuid, p_position int, p_lat float8, p_lng float8, p_now timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_pol public.policy_settings;
  v_dist float8;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'INVALID';
  end if;
  select i.id, i.status, i.trip_id, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = p_instance for update of i;
  if not found or v_inst.driver_id <> p_driver then raise exception 'NOT_YOURS'; end if;
  if v_inst.status <> 'in_progress' then raise exception 'NOT_IN_PROGRESS'; end if;
  select * into v_pol from public.policy_settings where id = 1;
  select extensions.st_distance(s.location, extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography)
    into v_dist from public.trip_stops s where s.trip_id = v_inst.trip_id and s.position = p_position;
  if not found then raise exception 'NO_STOP'; end if;
  if v_dist > v_pol.no_show_radius_m then raise exception 'TOO_FAR'; end if;
  insert into public.instance_stop_arrivals (instance_id, position, arrived_at, lat, lng)
    values (p_instance, p_position, p_now, p_lat, p_lng)
  on conflict (instance_id, position) do nothing;
end;
$$;
revoke all on function public.arrive_at_stop(uuid, uuid, int, float8, float8, timestamptz) from public, anon, authenticated;
grant execute on function public.arrive_at_stop(uuid, uuid, int, float8, float8, timestamptz) to service_role;

-- A confirmed passenger who has not shown up this long after the driver arrived at their pickup becomes a no-show.
-- Errors: NOT_YOURS, NOT_IN_PROGRESS, NOT_CONFIRMED, NOT_ARRIVED (no check-in yet), TOO_SOON.
create function public.mark_no_show(p_booking uuid, p_driver uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_inst_id uuid;
  v_inst record;
  v_b record;
  v_pol public.policy_settings;
  v_arrived timestamptz;
begin
  select trip_instance_id into v_inst_id from public.bookings where id = p_booking;
  if not found then raise exception 'NOT_YOURS'; end if;
  select i.id, i.status, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_inst_id for update of i;
  if v_inst.driver_id <> p_driver then raise exception 'NOT_YOURS'; end if;
  if v_inst.status <> 'in_progress' then raise exception 'NOT_IN_PROGRESS'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.status <> 'confirmed' then raise exception 'NOT_CONFIRMED'; end if;
  select * into v_pol from public.policy_settings where id = 1;
  select arrived_at into v_arrived from public.instance_stop_arrivals
    where instance_id = v_inst_id and position = v_b.pickup_position;
  if v_arrived is null then raise exception 'NOT_ARRIVED'; end if;
  if v_arrived + make_interval(mins => v_pol.no_show_wait_minutes) > p_now then raise exception 'TOO_SOON'; end if;
  update public.bookings set status = 'no_show', no_show_at = p_now where id = p_booking;
end;
$$;
revoke all on function public.mark_no_show(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.mark_no_show(uuid, uuid, timestamptz) to service_role;

-- Ends an in_progress instance: boarded -> completed, confirmed -> not_boarded, requested -> expired with a full refund,
-- unpaid holds -> expired. The caller has checked authority. Returns null when the instance is not in_progress.
create function public._end_instance(p_instance uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_b record;
  v_dp bigint;
  v_fee bigint;
  v_completed jsonb := '[]'::jsonb;
  v_not_boarded jsonb := '[]'::jsonb;
  v_refunded int := 0;
begin
  select i.id, i.status, i.trip_id, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = p_instance for update of i;
  if not found or v_inst.status <> 'in_progress' then return null; end if;
  for v_b in
    select b.id, b.passenger_id, b.status from public.bookings b
    where b.trip_instance_id = p_instance and b.status in ('boarded', 'confirmed', 'requested', 'pending_payment')
    order by b.id for update
  loop
    if v_b.status = 'boarded' then
      update public.bookings set status = 'completed', dropped_at = coalesce(dropped_at, p_now) where id = v_b.id;
    elsif v_b.status = 'confirmed' then
      update public.bookings set status = 'not_boarded' where id = v_b.id;
      v_not_boarded := v_not_boarded || jsonb_build_object('booking_id', v_b.id, 'passenger_id', v_b.passenger_id);
    elsif v_b.status = 'requested' then
      update public.bookings set status = 'expired', cancelled_at = p_now where id = v_b.id;
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
        where booking_id = v_b.id and account = 'driver_payable';
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
        where booking_id = v_b.id and account = 'platform_fees';
      perform public._refund_booking(v_b.id, v_inst.driver_id, v_dp, v_fee);
      v_refunded := v_refunded + 1;
    else
      -- A hold paid after the trip ended is refunded by confirm_payment (the instance is no longer scheduled).
      update public.bookings set status = 'expired' where id = v_b.id;
    end if;
  end loop;
  update public.trip_instances set status = 'completed', ended_at = p_now where id = p_instance;
  -- Everyone who rode, including passengers dropped off earlier (they all get asked to rate).
  select coalesce(jsonb_agg(jsonb_build_object('booking_id', b.id, 'passenger_id', b.passenger_id) order by b.id), '[]'::jsonb)
    into v_completed from public.bookings b where b.trip_instance_id = p_instance and b.status = 'completed';
  return jsonb_build_object('instance_id', p_instance, 'trip_id', v_inst.trip_id, 'driver_id', v_inst.driver_id,
                            'completed', v_completed, 'not_boarded', v_not_boarded, 'requests_refunded', v_refunded);
end;
$$;
revoke all on function public._end_instance(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._end_instance(uuid, timestamptz) to service_role;

-- Driver ends the trip. Errors: NOT_YOURS, NOT_IN_PROGRESS.
create function public.end_instance(p_instance uuid, p_driver uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not exists (
    select 1 from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = p_instance and t.driver_id = p_driver
  ) then raise exception 'NOT_YOURS'; end if;
  v_result := public._end_instance(p_instance, p_now);
  if v_result is null then raise exception 'NOT_IN_PROGRESS'; end if;
  return v_result;
end;
$$;
revoke all on function public.end_instance(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.end_instance(uuid, uuid, timestamptz) to service_role;

-- Boarded -> completed. When nobody is left boarded or confirmed the trip ends in the same transaction.
-- Returns {ended: bool, end: <end_instance result or null>}. Errors: NOT_YOURS, NOT_IN_PROGRESS, NOT_BOARDED.
create function public.drop_off(p_booking uuid, p_driver uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst_id uuid;
  v_inst record;
  v_b record;
  v_end jsonb := null;
begin
  select trip_instance_id into v_inst_id from public.bookings where id = p_booking;
  if not found then raise exception 'NOT_YOURS'; end if;
  select i.id, i.status, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_inst_id for update of i;
  if v_inst.driver_id <> p_driver then raise exception 'NOT_YOURS'; end if;
  if v_inst.status <> 'in_progress' then raise exception 'NOT_IN_PROGRESS'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.status <> 'boarded' then raise exception 'NOT_BOARDED'; end if;
  update public.bookings set status = 'completed', dropped_at = p_now where id = p_booking;
  if not exists (
    select 1 from public.bookings where trip_instance_id = v_inst_id and status in ('boarded', 'confirmed')
  ) then
    v_end := public._end_instance(v_inst_id, p_now);
  end if;
  return jsonb_build_object('ended', v_end is not null, 'end', v_end);
end;
$$;
revoke all on function public.drop_off(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.drop_off(uuid, uuid, timestamptz) to service_role;

-- Passenger answers "Did you ride?". Yes -> completed. No -> refund_due, seat + fee to refund_payable.
-- Errors: NOT_ANSWERABLE.
create function public.answer_unconfirmed(p_booking uuid, p_passenger uuid, p_rode boolean, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_inst_id uuid;
  v_driver uuid;
  v_b record;
  v_dp bigint;
  v_fee bigint;
begin
  select trip_instance_id into v_inst_id from public.bookings where id = p_booking and passenger_id = p_passenger;
  if not found then raise exception 'NOT_ANSWERABLE'; end if;
  select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = v_inst_id for update of i;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.passenger_id <> p_passenger or v_b.status <> 'not_boarded' then raise exception 'NOT_ANSWERABLE'; end if;
  if p_rode then
    update public.bookings set status = 'completed', dropped_at = p_now where id = p_booking;
  else
    update public.bookings set status = 'refund_due' where id = p_booking;
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
      where booking_id = p_booking and account = 'driver_payable';
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
      where booking_id = p_booking and account = 'platform_fees';
    perform public._refund_booking(p_booking, v_driver, v_dp, v_fee);
  end if;
end;
$$;
revoke all on function public.answer_unconfirmed(uuid, uuid, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.answer_unconfirmed(uuid, uuid, boolean, timestamptz) to service_role;

-- Job: not_boarded bookings nobody answered for unconfirmed_release_hours after the trip ended -> completed.
create function public.complete_unconfirmed(p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_pol public.policy_settings;
  v_b record;
  v_n int := 0;
begin
  select * into v_pol from public.policy_settings where id = 1;
  for v_b in
    select b.id, b.trip_instance_id from public.bookings b
    join public.trip_instances i on i.id = b.trip_instance_id
    where b.status = 'not_boarded' and i.ended_at + make_interval(hours => v_pol.unconfirmed_release_hours) <= p_now
    order by b.trip_instance_id, b.id
  loop
    perform 1 from public.trip_instances where id = v_b.trip_instance_id for update;
    perform 1 from public.bookings where id = v_b.id and status = 'not_boarded' for update;
    if not found then continue; end if;
    update public.bookings set status = 'completed', dropped_at = p_now where id = v_b.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.complete_unconfirmed(timestamptz) from public, anon, authenticated;
grant execute on function public.complete_unconfirmed(timestamptz) to service_role;

-- Job: in_progress instances forgotten past their last stop + auto_end_after_minutes. Returns each end_instance result.
create function public.auto_end_instances(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pol public.policy_settings;
  v_i record;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  select * into v_pol from public.policy_settings where id = 1;
  for v_i in
    select i.id from public.trip_instances i
    where i.status = 'in_progress'
      and i.departure_at
        + make_interval(mins => coalesce((select max(s.minutes_from_start) from public.trip_stops s where s.trip_id = i.trip_id), 0))
        + make_interval(mins => v_pol.auto_end_after_minutes) <= p_now
    order by i.id
  loop
    v_r := public._end_instance(v_i.id, p_now);
    if v_r is not null then v_out := v_out || v_r; end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.auto_end_instances(timestamptz) from public, anon, authenticated;
grant execute on function public.auto_end_instances(timestamptz) to service_role;

-- Job: scheduled instances with live bookings that never started within driver_no_show_after_minutes of departure.
-- Cancelled through _cancel_instance with penalties (late: strike and fee), full refunds. Returns each cancel result.
create function public.cancel_no_show_instances(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pol public.policy_settings;
  v_i record;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  select * into v_pol from public.policy_settings where id = 1;
  for v_i in
    select i.id from public.trip_instances i
    where i.status = 'scheduled'
      and i.departure_at + make_interval(mins => v_pol.driver_no_show_after_minutes) <= p_now
      and exists (select 1 from public.bookings b where b.trip_instance_id = i.id and b.status in ('requested', 'confirmed'))
    order by i.id
  loop
    v_r := public._cancel_instance(v_i.id, p_now, true, 'driver_no_show');
    if v_r is not null then v_out := v_out || v_r; end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.cancel_no_show_instances(timestamptz) from public, anon, authenticated;
grant execute on function public.cancel_no_show_instances(timestamptz) to service_role;
