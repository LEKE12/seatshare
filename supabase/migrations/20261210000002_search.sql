-- Search: find scheduled trip instances by pickup/drop-off. Task 6 redefines search_trips with a live seat count.
create function public.search_trips(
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
         i.seats_offered,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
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
    and i.seats_offered > 0
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false))
    and (not coalesce(p_women_drivers_only, false) or dp.gender = 'female')
  order by 7, 1;
$$;
revoke all on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  to service_role;

-- One instance with explicit stop positions, under the same visibility rules as search_trips.
create function public.instance_detail(
  p_instance uuid, p_pickup_position int, p_dropoff_position int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean
)
language sql stable security definer set search_path = '' as $$
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  join public.trip_stops pu on pu.trip_id = t.id and pu.position = p_pickup_position
  join public.trip_stops dr on dr.trip_id = t.id and dr.position = p_dropoff_position
  where i.id = p_instance
    and dr.position > pu.position
    and i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.seats_offered > 0
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false));
$$;
revoke all on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) to service_role;
