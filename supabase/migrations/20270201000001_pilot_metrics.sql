-- Pilot metrics: the search_events record table, the route_supply query, the 6-month purge, and search_trips
-- now returning full instances (seats_left = 0) so a search can be recorded as 'full' rather than 'none'.

-- ---------- search_events ----------
create table public.search_events (
  id bigint generated always as identity primary key,
  searched_at timestamptz not null,
  from_area text not null,
  to_area text not null,
  wanted_hour int check (wanted_hour between 0 and 23), -- null when no time was searched
  outcome text not null check (outcome in ('found', 'full', 'none')),
  company_only boolean not null default false
);
create index search_events_searched_at_idx on public.search_events (searched_at);
alter table public.search_events enable row level security; -- no policies: service role only
revoke all on public.search_events from anon, authenticated;

-- ---------- route_supply ----------
create function public.route_supply(p_from timestamptz, p_to timestamptz)
returns table (
  instance_id uuid, departure_at timestamptz, seats_offered int, seats_booked int,
  first_lat float8, first_lng float8, last_lat float8, last_lng float8
)
language sql stable security definer set search_path = '' as $$
  select i.id, i.departure_at, i.seats_offered, live.n,
         extensions.st_y(fs.location::extensions.geometry), extensions.st_x(fs.location::extensions.geometry),
         extensions.st_y(ls.location::extensions.geometry), extensions.st_x(ls.location::extensions.geometry)
  from public.trip_instances i
  cross join lateral (
    select s.location from public.trip_stops s where s.trip_id = i.trip_id order by s.position asc limit 1
  ) fs
  cross join lateral (
    select s.location from public.trip_stops s where s.trip_id = i.trip_id order by s.position desc limit 1
  ) ls
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id and b.status in ('confirmed', 'boarded', 'not_boarded', 'completed', 'no_show')
  ) live
  where i.departure_at >= p_from and i.departure_at < p_to and i.status <> 'cancelled'
  order by i.departure_at, i.id;
$$;
revoke all on function public.route_supply(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.route_supply(timestamptz, timestamptz) to service_role;

-- ---------- purge ----------
create function public.purge_search_events(p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.search_events where searched_at < p_now - interval '6 months';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.purge_search_events(timestamptz) from public, anon, authenticated;
grant execute on function public.purge_search_events(timestamptz) to service_role;

-- ---------- search_trips ----------
-- Latest body: 20261230000003_group_trips.sql. Only change: the `seats_offered - live.n > 0` filter is gone, so full
-- instances come back with seats_left = 0 (the caller filters them out of what it shows).
create or replace function public.search_trips(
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
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false))
    and (not coalesce(p_women_drivers_only, false) or dp.gender = 'female')
    and (t.visibility <> 'group' or (public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id)))
    and (not coalesce(p_company_only, false) or (t.visibility <> 'public' and public._is_company_member(p_viewer, t.company_id) and public._is_company_member(t.driver_id, t.company_id)))
  order by strikes_30d.n asc, 7, 1;
$$;
