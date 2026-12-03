-- Phase 4 task 3: group trips. Visibility (public / group / both), member-only search and detail,
-- and a 0 booking fee for a member booking a group or both trip of their own company.

-- trips.visibility already exists (public only); widen it and add the company.
alter table public.trips drop constraint trips_visibility_check;
alter table public.trips
  add constraint trips_visibility_check check (visibility in ('public', 'group', 'both')),
  add column company_id uuid references public.companies on delete restrict,
  add constraint trips_visibility_company check ((visibility = 'public') = (company_id is null));

-- A trip's company audience (group/both) only works while its driver is still an active member too.
-- Is this user an active member of this (active) company? Server-side only (service role).
create function public._is_company_member(p_user uuid, p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and p_company is not null and exists (
    select 1 from public.company_members m join public.companies c on c.id = m.company_id
    where m.user_id = p_user and m.company_id = p_company and m.status = 'active' and c.status = 'active'
  );
$$;
revoke all on function public._is_company_member(uuid, uuid) from public, anon, authenticated;
grant execute on function public._is_company_member(uuid, uuid) to service_role;

-- RLS helper: is the current JWT user an active member of this company? Takes no user id, so it cannot probe other people.
create function public._i_am_company_member(p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public._is_company_member((select auth.uid()), p_company);
$$;
revoke all on function public._i_am_company_member(uuid) from public;
grant execute on function public._i_am_company_member(uuid) to anon, authenticated, service_role;

-- RLS helper for group trips: the JWT user is a member and the trip's driver still is too.
create function public._i_am_company_trip_viewer(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public._i_am_company_member(p_company) and public._is_company_member(p_driver, p_company);
$$;
revoke all on function public._i_am_company_trip_viewer(uuid, uuid) from public;
grant execute on function public._i_am_company_trip_viewer(uuid, uuid) to anon, authenticated, service_role;

-- trips_select: keep the owner and active-driver rules; group trips also need membership of the trip's company.
drop policy trips_select on public.trips;
create policy trips_select on public.trips
  for select to anon, authenticated
  using (
    driver_id = (select auth.uid())
    or (
      status = 'active'
      and public.driver_is_active(driver_id)
      and (not women_only or public.is_verified_woman())
      and (visibility <> 'group' or public._i_am_company_trip_viewer(company_id, driver_id))
    )
  );

create or replace function public.can_view_trip(p_user uuid, p_trip uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip
      and (
        t.driver_id = p_user
        or (
          t.status = 'active'
          and public.driver_is_active(t.driver_id)
          and (
            not t.women_only
            or coalesce((select p.gender = 'female' and p.verification_status = 'verified' from public.profiles p where p.id = p_user), false)
          )
          and (t.visibility <> 'group' or (public._is_company_member(p_user, t.company_id) and public._is_company_member(t.driver_id, t.company_id)))
        )
      )
  );
$$;

-- post_trip: stores visibility and company. Only an active member of the company may post group or both trips (NOT_MEMBER).
create or replace function public.post_trip(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t jsonb := payload -> 'trip';
  new_id uuid;
  s jsonb;
  v_visibility text := coalesce(t ->> 'visibility', 'public');
  v_company uuid := nullif(t ->> 'company_id', '')::uuid;
begin
  if v_visibility not in ('public', 'group', 'both') then raise exception 'BAD_VISIBILITY'; end if;
  if v_visibility = 'public' then
    v_company := null;
  elsif not public._is_company_member((t ->> 'driver_id')::uuid, v_company) then
    raise exception 'NOT_MEMBER';
  end if;

  insert into public.trips (
    driver_id, kind, departure_time, one_off_date, days_of_week, start_date, end_date,
    seats_offered, rate_per_km_kobo, women_only, no_smoking, has_ac, quiet_ride, booking_mode,
    visibility, company_id
  ) values (
    (t ->> 'driver_id')::uuid, t ->> 'kind', (t ->> 'departure_time')::time, (t ->> 'one_off_date')::date,
    case when t -> 'days_of_week' is null or jsonb_typeof(t -> 'days_of_week') = 'null' then null
         else array(select jsonb_array_elements_text(t -> 'days_of_week')::int) end,
    (t ->> 'start_date')::date, (t ->> 'end_date')::date,
    (t ->> 'seats_offered')::int, (t ->> 'rate_per_km_kobo')::int,
    coalesce((t ->> 'women_only')::boolean, false), coalesce((t ->> 'no_smoking')::boolean, false),
    coalesce((t ->> 'has_ac')::boolean, false), coalesce((t ->> 'quiet_ride')::boolean, false),
    coalesce(t ->> 'booking_mode', 'instant'),
    v_visibility, v_company
  ) returning id into new_id;

  for s in select * from jsonb_array_elements(payload -> 'stops') loop
    insert into public.trip_stops (trip_id, position, place_id, name, location, km_from_start_m, minutes_from_start)
    values (
      new_id, (s ->> 'position')::int, s ->> 'place_id', s ->> 'name',
      extensions.st_setsrid(extensions.st_makepoint((s ->> 'lng')::float8, (s ->> 'lat')::float8), 4326)::extensions.geography,
      (s ->> 'km_from_start_m')::int, (s ->> 'minutes_from_start')::int
    );
  end loop;

  insert into public.trip_instances (trip_id, departure_at, seats_offered)
  select new_id, x::timestamptz, (t ->> 'seats_offered')::int
  from jsonb_array_elements_text(coalesce(payload -> 'instances', '[]'::jsonb)) x
  on conflict (trip_id, departure_at) do nothing;

  return new_id;
end;
$$;
revoke all on function public.post_trip(jsonb) from public, anon, authenticated;
grant execute on function public.post_trip(jsonb) to service_role;

-- ---------- search with visibility ----------
-- Non-members of the trip's company never get group trips. company_name is only returned to members of that company.
-- p_company_only (members): only group and both trips of the viewer's own company.

drop function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz);
create function public.search_trips(
  p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8,
  p_window_start timestamptz, p_window_end timestamptz, p_radius_m int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_women_drivers_only boolean, p_now timestamptz,
  p_company_only boolean default false
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean,
  rating_avg numeric(2,1), trips_count int, visibility text, company_name text
)
language sql stable security definer set search_path = '' as $$
  with origin as (select extensions.st_setsrid(extensions.st_makepoint(p_from_lng, p_from_lat), 4326)::extensions.geography as g),
       dest as (select extensions.st_setsrid(extensions.st_makepoint(p_to_lng, p_to_lat), 4326)::extensions.geography as g)
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride,
         st.rating_avg, coalesce(st.trips_count, 0),
         t.visibility,
         case when t.visibility <> 'public' and public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id) then co.name end
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  left join public.companies co on co.id = t.company_id
  left join public.profile_stats st on st.user_id = t.driver_id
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
    and (t.visibility <> 'group' or (public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id)))
    and (not coalesce(p_company_only, false) or (t.visibility <> 'public' and public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id)))
  order by strikes_30d.n asc, 7, 1;
$$;
revoke all on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)
  from public, anon, authenticated;
grant execute on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)
  to service_role;

drop function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz);
create function public.instance_detail(
  p_instance uuid, p_pickup_position int, p_dropoff_position int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean,
  rating_avg numeric(2,1), trips_count int, visibility text, company_name text
)
language sql stable security definer set search_path = '' as $$
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride,
         st.rating_avg, coalesce(st.trips_count, 0),
         t.visibility,
         case when t.visibility <> 'public' and public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id) then co.name end
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  left join public.companies co on co.id = t.company_id
  left join public.profile_stats st on st.user_id = t.driver_id
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id
      and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
  ) live
  join public.trip_stops pu on pu.trip_id = t.id and pu.position = p_pickup_position
  join public.trip_stops dr on dr.trip_id = t.id and dr.position = p_dropoff_position
  where i.id = p_instance
    and dr.position > pu.position
    and i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.seats_offered > 0
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false))
    and (t.visibility <> 'group' or (public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id)));
$$;
revoke all on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) to service_role;

-- ---------- create_booking_hold ----------
-- A group trip needs a member passenger and a driver who is still a member (NOT_AVAILABLE). A member booking a group or both trip of their company pays no booking fee.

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

  for v_item in
    select (x ->> 'instance_id')::uuid as instance_id,
           (x ->> 'pickup_position')::int as pickup_position,
           (x ->> 'dropoff_position')::int as dropoff_position,
           (x ->> 'segment_m')::int as segment_m,
           (x ->> 'seat_price_kobo')::bigint as seat_price_kobo,
           (x ->> 'booking_fee_kobo')::bigint as booking_fee_kobo
    from jsonb_array_elements(p_items) x order by 1
  loop
    select i.id, i.status, i.departure_at, i.seats_offered, t.booking_mode, t.visibility, t.company_id, t.driver_id into v_inst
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
    v_fees := v_fees || jsonb_build_object(v_item.instance_id::text, v_fee);
    v_total := v_total + v_item.seat_price_kobo + v_fee;
  end loop;

  insert into public.payments (reference, passenger_id, amount_kobo, provider)
    values (p_reference, p_passenger, v_total, p_provider) returning id into v_payment;

  -- An expired pending hold from the same passenger no longer counts as live; mark it so the unique index lets the new hold in.
  update public.bookings set status = 'expired'
    where passenger_id = p_passenger and status = 'pending_payment' and hold_expires_at <= p_now
      and trip_instance_id in (select (x ->> 'instance_id')::uuid from jsonb_array_elements(p_items) x);

  insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position,
                               segment_m, seat_price_kobo, booking_fee_kobo, hold_expires_at)
    select v_payment, (x ->> 'instance_id')::uuid, p_passenger, (x ->> 'pickup_position')::int,
           (x ->> 'dropoff_position')::int, (x ->> 'segment_m')::int, (x ->> 'seat_price_kobo')::bigint,
           (v_fees ->> (x ->> 'instance_id'))::bigint, p_now + make_interval(mins => p_hold_minutes)
    from jsonb_array_elements(p_items) x;
  return v_payment;
end;
$$;
revoke all on function public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb) from public, anon, authenticated;
grant execute on function public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb) to service_role;
