-- Phase 3 task 5: trip day (start, live location, boarding codes, reminders).

alter table public.trip_instances
  add column reminded_60_at timestamptz,
  add column reminded_15_at timestamptz;

-- Latest driver position per instance. Writes go through record_location (service role) only.
create table public.instance_locations (
  instance_id uuid primary key references public.trip_instances on delete cascade,
  lat float8 not null check (lat between -90 and 90),
  lng float8 not null check (lng between -180 and 180),
  accuracy_m int,
  recorded_at timestamptz not null
);
alter table public.instance_locations enable row level security;
revoke insert, update, delete, truncate on public.instance_locations from anon, authenticated;
create policy instance_locations_select on public.instance_locations for select to authenticated
  using (exists (
    select 1 from public.trip_instances i
    join public.trips t on t.id = i.trip_id
    where i.id = instance_locations.instance_id
      and i.status = 'in_progress'
      and (
        t.driver_id = (select auth.uid())
        or exists (
          select 1 from public.bookings b
          where b.trip_instance_id = i.id and b.passenger_id = (select auth.uid())
            and b.status in ('confirmed', 'boarded')
        )
      )
  ));

-- Failed and successful code attempts, per instance. Service only.
create table public.boarding_attempts (
  id bigserial primary key,
  instance_id uuid not null references public.trip_instances on delete cascade,
  attempted_at timestamptz not null,
  ok boolean not null
);
create index boarding_attempts_idx on public.boarding_attempts (instance_id, attempted_at desc);
alter table public.boarding_attempts enable row level security;
revoke all on public.boarding_attempts from anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'instance_locations') then
    alter publication supabase_realtime add table public.instance_locations;
  end if;
end $$;

-- scheduled -> in_progress inside the start window. Raises TOO_EARLY or NOT_STARTABLE.
create function public.start_instance(p_instance uuid, p_driver uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_pol public.policy_settings;
begin
  select * into v_pol from public.policy_settings where id = 1;
  select i.id, i.status, i.departure_at, t.driver_id, t.status as trip_status, dp.status as driver_status into v_inst
    from public.trip_instances i
    join public.trips t on t.id = i.trip_id
    join public.profiles dp on dp.id = t.driver_id
    where i.id = p_instance for update of i;
  if not found or v_inst.driver_id <> p_driver or v_inst.status <> 'scheduled'
     or v_inst.trip_status = 'stopped' or v_inst.driver_status <> 'active' then
    raise exception 'NOT_STARTABLE';
  end if;
  if p_now < v_inst.departure_at - make_interval(mins => v_pol.start_window_minutes) then
    raise exception 'TOO_EARLY';
  end if;
  if p_now > v_inst.departure_at + make_interval(mins => v_pol.driver_no_show_after_minutes) then
    raise exception 'NOT_STARTABLE';
  end if;
  update public.trip_instances set status = 'in_progress', started_at = p_now where id = p_instance;
end;
$$;
revoke all on function public.start_instance(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.start_instance(uuid, uuid, timestamptz) to service_role;

-- Stores the driver's position unless one was stored less than p_min_seconds ago. Returns 'written' or 'throttled'.
create function public.record_location(
  p_instance uuid, p_driver uuid, p_lat float8, p_lng float8, p_accuracy int, p_now timestamptz, p_min_seconds int
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or (p_accuracy is not null and p_accuracy < 0) then
    raise exception 'INVALID';
  end if;
  perform 1 from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = p_instance and i.status = 'in_progress' and t.driver_id = p_driver for share of i;
  if not found then raise exception 'NOT_YOURS'; end if;
  insert into public.instance_locations as l (instance_id, lat, lng, accuracy_m, recorded_at)
    values (p_instance, p_lat, p_lng, p_accuracy, p_now)
  on conflict (instance_id) do update
    set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, recorded_at = excluded.recorded_at
    where l.recorded_at <= p_now - make_interval(secs => p_min_seconds);
  get diagnostics v_n = row_count;
  return case when v_n = 1 then 'written' else 'throttled' end;
end;
$$;
revoke all on function public.record_location(uuid, uuid, float8, float8, int, timestamptz, int) from public, anon, authenticated;
grant execute on function public.record_location(uuid, uuid, float8, float8, int, timestamptz, int) to service_role;

-- Driver enters a passenger's 4-digit code. Wrong attempts are counted per instance in the lock window.
create function public.board_with_code(p_instance uuid, p_driver uuid, p_code text, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_pol public.policy_settings;
  v_wrong int;
  v_booking uuid;
begin
  select * into v_pol from public.policy_settings where id = 1;
  select i.id, i.status, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = p_instance for update of i;
  if not found or v_inst.driver_id <> p_driver then raise exception 'NOT_YOURS'; end if;
  if v_inst.status <> 'in_progress' then
    return jsonb_build_object('ok', false, 'error', 'NOT_STARTED');
  end if;

  select count(*)::int into v_wrong from public.boarding_attempts
    where instance_id = p_instance and not ok
      and attempted_at > p_now - make_interval(mins => v_pol.boarding_lock_minutes);
  if v_wrong >= v_pol.boarding_max_wrong then
    return jsonb_build_object('ok', false, 'error', 'LOCKED');
  end if;

  select id into v_booking from public.bookings
    where trip_instance_id = p_instance and status = 'confirmed' and boarding_code = p_code
    for update;
  if v_booking is null then
    insert into public.boarding_attempts (instance_id, attempted_at, ok) values (p_instance, p_now, false);
    return jsonb_build_object('ok', false, 'error', 'WRONG');
  end if;
  update public.bookings set status = 'boarded', boarded_at = p_now where id = v_booking;
  insert into public.boarding_attempts (instance_id, attempted_at, ok) values (p_instance, p_now, true);
  return jsonb_build_object('ok', true, 'booking_id', v_booking);
end;
$$;
revoke all on function public.board_with_code(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.board_with_code(uuid, uuid, text, timestamptz) to service_role;

-- Stops with coordinates (the geography column is not readable as lat/lng through PostgREST).
create function public.trip_stops_xy(p_trip uuid)
returns table (stop_position int, stop_name text, lat float8, lng float8, minutes_from_start int)
language sql stable security definer set search_path = '' as $$
  select s.position, s.name, extensions.st_y(s.location::extensions.geometry), extensions.st_x(s.location::extensions.geometry),
         s.minutes_from_start
  from public.trip_stops s where s.trip_id = p_trip order by s.position;
$$;
revoke all on function public.trip_stops_xy(uuid) from public, anon, authenticated;
grant execute on function public.trip_stops_xy(uuid) to service_role;

-- Reminder claims: the update that selects the rows also marks them, so overlapping job runs never both get a row.
-- p_kind 60: pickup is 15..60 min away. p_kind 15: pickup is within 15 min (also settles the 60 reminder).
create function public.claim_booking_reminders(p_now timestamptz, p_kind int)
returns table (
  r_booking uuid, r_passenger uuid, r_driver uuid, r_instance uuid, r_code text, r_pickup_name text, r_pickup_at timestamptz
)
language sql security definer set search_path = '' as $$
  with due as (
    select b.id from public.bookings b
    join public.trip_instances i on i.id = b.trip_instance_id
    join public.trip_stops s on s.trip_id = i.trip_id and s.position = b.pickup_position
    where b.status = 'confirmed' and i.status = 'scheduled'
      and i.departure_at + make_interval(mins => s.minutes_from_start) > p_now
      and (
        (p_kind = 60 and b.reminded_60_at is null
          and i.departure_at + make_interval(mins => s.minutes_from_start) > p_now + interval '15 minutes'
          and i.departure_at + make_interval(mins => s.minutes_from_start) <= p_now + interval '60 minutes')
        or (p_kind = 15 and b.reminded_15_at is null
          and i.departure_at + make_interval(mins => s.minutes_from_start) <= p_now + interval '15 minutes')
      )
    order by b.id
    for update of b skip locked
  ), upd as (
    update public.bookings b set
      reminded_60_at = case when p_kind = 60 then p_now else coalesce(b.reminded_60_at, p_now) end,
      reminded_15_at = case when p_kind = 15 then p_now else b.reminded_15_at end
    from due where b.id = due.id
    returning b.id, b.passenger_id, b.trip_instance_id, b.boarding_code, b.pickup_position
  )
  select u.id, u.passenger_id, t.driver_id, u.trip_instance_id, u.boarding_code::text, s.name,
         i.departure_at + make_interval(mins => s.minutes_from_start)
  from upd u
  join public.trip_instances i on i.id = u.trip_instance_id
  join public.trips t on t.id = i.trip_id
  join public.trip_stops s on s.trip_id = t.id and s.position = u.pickup_position;
$$;
revoke all on function public.claim_booking_reminders(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_booking_reminders(timestamptz, int) to service_role;

create function public.claim_driver_reminders(p_now timestamptz, p_kind int)
returns table (r_instance uuid, r_driver uuid, r_departure_at timestamptz, r_first_stop text, r_passengers int)
language sql security definer set search_path = '' as $$
  with due as (
    select i.id from public.trip_instances i
    where i.status = 'scheduled' and i.departure_at > p_now
      and exists (select 1 from public.bookings b where b.trip_instance_id = i.id and b.status = 'confirmed')
      and (
        (p_kind = 60 and i.reminded_60_at is null
          and i.departure_at > p_now + interval '15 minutes' and i.departure_at <= p_now + interval '60 minutes')
        or (p_kind = 15 and i.reminded_15_at is null and i.departure_at <= p_now + interval '15 minutes')
      )
    order by i.id
    for update of i skip locked
  ), upd as (
    update public.trip_instances i set
      reminded_60_at = case when p_kind = 60 then p_now else coalesce(i.reminded_60_at, p_now) end,
      reminded_15_at = case when p_kind = 15 then p_now else i.reminded_15_at end
    from due where i.id = due.id
    returning i.id, i.trip_id, i.departure_at
  )
  select u.id, t.driver_id, u.departure_at,
         (select s.name from public.trip_stops s where s.trip_id = t.id order by s.position limit 1),
         (select count(*)::int from public.bookings b where b.trip_instance_id = u.id and b.status = 'confirmed')
  from upd u join public.trips t on t.id = u.trip_id;
$$;
revoke all on function public.claim_driver_reminders(timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_driver_reminders(timestamptz, int) to service_role;
