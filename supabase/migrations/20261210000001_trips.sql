-- Phase 2: trips area. Task 3 adds postgis + pricing_settings; Task 4 appends trips tables.
create extension if not exists postgis with schema extensions;

create table public.pricing_settings (
  id int primary key default 1 check (id = 1),
  rate_per_km_kobo int not null check (rate_per_km_kobo > 0),
  band_min_pct int not null check (band_min_pct > 0),
  band_max_pct int not null check (band_max_pct >= band_min_pct),
  rounding_kobo int not null check (rounding_kobo > 0),
  min_seat_price_kobo int not null check (min_seat_price_kobo >= 0),
  booking_fee_kobo int not null check (booking_fee_kobo >= 0),
  search_radius_m int not null check (search_radius_m > 0),
  hold_minutes int not null check (hold_minutes > 0),
  updated_at timestamptz not null default now()
);

insert into public.pricing_settings
  (id, rate_per_km_kobo, band_min_pct, band_max_pct, rounding_kobo, min_seat_price_kobo,
   booking_fee_kobo, search_radius_m, hold_minutes)
values (1, 4000, 70, 120, 5000, 5000, 10000, 2000, 15);

alter table public.pricing_settings enable row level security;
create policy pricing_settings_select on public.pricing_settings
  for select to anon, authenticated using (true);

-- Trips: a driver's one-off or repeating commute; instances are the dated departures.
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles on delete cascade,
  kind text not null check (kind in ('one_off', 'repeating')),
  departure_time time not null,
  one_off_date date,
  days_of_week int[],
  start_date date,
  end_date date,
  seats_offered int not null check (seats_offered between 1 and 7),
  rate_per_km_kobo int not null,
  women_only boolean not null default false,
  no_smoking boolean not null default false,
  has_ac boolean not null default false,
  quiet_ride boolean not null default false,
  visibility text not null default 'public' check (visibility in ('public')), -- groups: Phase 4
  status text not null default 'active' check (status in ('active', 'stopped')),
  created_at timestamptz not null default now()
);
create index trips_driver_idx on public.trips (driver_id);

create table public.trip_stops (
  trip_id uuid not null references public.trips on delete cascade,
  position int not null,
  place_id text not null,
  name text not null,
  location extensions.geography(Point, 4326) not null,
  km_from_start_m int not null,
  minutes_from_start int not null,
  primary key (trip_id, position)
);
create index trip_stops_location_idx on public.trip_stops using gist (location);

create table public.trip_instances (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  departure_at timestamptz not null,
  seats_offered int not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled', 'completed')),
  unique (trip_id, departure_at)
);
create index trip_instances_departure_idx on public.trip_instances (departure_at);

alter table public.trips enable row level security;
alter table public.trip_stops enable row level security;
alter table public.trip_instances enable row level security;

-- Security definer so anon (no access to profiles) can evaluate the women-only rule; pinned search_path.
create function public.is_verified_woman() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.gender = 'female' and p.verification_status = 'verified' from public.profiles p where p.id = auth.uid()),
    false
  );
$$;
revoke all on function public.is_verified_woman() from public;
grant execute on function public.is_verified_woman() to anon, authenticated;

-- Public active trips are open to everyone; women-only trips only to the driver and verified women.
create policy trips_select on public.trips
  for select to anon, authenticated
  using (
    driver_id = (select auth.uid())
    or (
      status = 'active'
      and (
        not women_only
        or public.is_verified_woman()
      )
    )
  );

-- Stops and instances follow the visibility of their trip (the trips policy applies to the subquery).
create policy trip_stops_select on public.trip_stops
  for select to anon, authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id));
create policy trip_instances_select on public.trip_instances
  for select to anon, authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id));

-- Atomic trip creation: trip + stops + instances in one transaction.
-- payload = { trip: {...}, stops: [{position, place_id, name, lat, lng, km_from_start_m, minutes_from_start}], instances: [timestamptz] }
create function public.post_trip(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t jsonb := payload -> 'trip';
  new_id uuid;
  s jsonb;
begin
  insert into public.trips (
    driver_id, kind, departure_time, one_off_date, days_of_week, start_date, end_date,
    seats_offered, rate_per_km_kobo, women_only, no_smoking, has_ac, quiet_ride
  ) values (
    (t ->> 'driver_id')::uuid, t ->> 'kind', (t ->> 'departure_time')::time, (t ->> 'one_off_date')::date,
    case when t -> 'days_of_week' is null or jsonb_typeof(t -> 'days_of_week') = 'null' then null
         else array(select jsonb_array_elements_text(t -> 'days_of_week')::int) end,
    (t ->> 'start_date')::date, (t ->> 'end_date')::date,
    (t ->> 'seats_offered')::int, (t ->> 'rate_per_km_kobo')::int,
    coalesce((t ->> 'women_only')::boolean, false), coalesce((t ->> 'no_smoking')::boolean, false),
    coalesce((t ->> 'has_ac')::boolean, false), coalesce((t ->> 'quiet_ride')::boolean, false)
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
