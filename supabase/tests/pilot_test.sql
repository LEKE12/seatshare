begin;
select plan(16);

-- ---------- privileges ----------
select ok(not has_function_privilege('anon', 'public.route_supply(timestamptz, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.route_supply(timestamptz, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.route_supply(timestamptz, timestamptz)', 'execute'),
  'route_supply is service_role only');
select ok(not has_function_privilege('anon', 'public.purge_search_events(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.purge_search_events(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.purge_search_events(timestamptz)', 'execute'),
  'purge_search_events is service_role only');
select ok(not has_function_privilege('anon', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute')
  and has_function_privilege('service_role', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute'),
  'search_trips stays service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public.route_supply(timestamptz, timestamptz)'),
       to_regprocedure('public.purge_search_events(timestamptz)'),
       to_regprocedure('public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)'))),
  3, 'the pilot functions are security definer with search_path = ''''');

-- ---------- search_events is service only ----------
select ok((select relrowsecurity from pg_class where oid = 'public.search_events'::regclass), 'search_events has RLS on');
select ok(not has_table_privilege('anon', 'public.search_events', 'select')
  and not has_table_privilege('authenticated', 'public.search_events', 'select')
  and not has_table_privilege('anon', 'public.search_events', 'insert')
  and not has_table_privilege('authenticated', 'public.search_events', 'insert'),
  'anon and authenticated can neither select nor insert search_events');
select throws_ok($$insert into public.search_events (searched_at, from_area, to_area, wanted_hour, outcome) values (now(), 'a', 'b', 24, 'found')$$,
  '23514', null, 'wanted_hour must be 0-23');
select throws_ok($$insert into public.search_events (searched_at, from_area, to_area, outcome) values (now(), 'a', 'b', 'maybe')$$,
  '23514', null, 'outcome must be found, full or none');

-- ---------- fixtures ----------
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000006a1', '2348000006001', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000006a2', '2348000006002', 'authenticated', 'authenticated');
insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo) values
  ('00000000-0000-0000-0000-0000000006b1', '00000000-0000-0000-0000-0000000006a1', 'one_off', '06:45', '2027-03-10', 1, 4000),
  ('00000000-0000-0000-0000-0000000006b2', '00000000-0000-0000-0000-0000000006a1', 'one_off', '08:45', '2027-03-10', 3, 4000);
-- both trips: Yaba (6.5, 3.37) -> Marina (6.45, 3.39); the first stop is inserted last to prove position ordering
insert into public.trip_stops (trip_id, position, place_id, name, location, km_from_start_m, minutes_from_start)
  select t, 1, 'marina', 'Marina', extensions.st_setsrid(extensions.st_makepoint(3.39, 6.45), 4326)::extensions.geography, 8000, 30
  from unnest(array['00000000-0000-0000-0000-0000000006b1', '00000000-0000-0000-0000-0000000006b2']::uuid[]) t;
insert into public.trip_stops (trip_id, position, place_id, name, location, km_from_start_m, minutes_from_start)
  select t, 0, 'yaba', 'Yaba', extensions.st_setsrid(extensions.st_makepoint(3.37, 6.5), 4326)::extensions.geography, 0, 0
  from unnest(array['00000000-0000-0000-0000-0000000006b1', '00000000-0000-0000-0000-0000000006b2']::uuid[]) t;
insert into public.trip_instances (id, trip_id, departure_at, seats_offered, status) values
  ('00000000-0000-0000-0000-0000000006e1', '00000000-0000-0000-0000-0000000006b1', '2027-03-10T05:45:00Z', 1, 'scheduled'),
  ('00000000-0000-0000-0000-0000000006e2', '00000000-0000-0000-0000-0000000006b2', '2027-03-10T07:45:00Z', 3, 'cancelled');
insert into public.payments (id, reference, passenger_id, amount_kobo, provider) values
  ('00000000-0000-0000-0000-0000000006c1', 'ss_pgtap_pilot', '00000000-0000-0000-0000-0000000006a2', 15000, 'fake');
insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo, status, hold_expires_at)
  values ('00000000-0000-0000-0000-0000000006c1', '00000000-0000-0000-0000-0000000006e1', '00000000-0000-0000-0000-0000000006a2', 0, 1, 8000, 5000, 10000, 'confirmed', now());

-- more passengers on e1: completed, no_show and not_boarded count as booked seats (with the confirmed one: 4)
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000006a3', '2348000006003', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000006a4', '2348000006004', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000006a5', '2348000006005', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000006a6', '2348000006006', 'authenticated', 'authenticated');
insert into public.payments (id, reference, passenger_id, amount_kobo, provider) values
  ('00000000-0000-0000-0000-0000000006c3', 'ss_pgtap_pilot3', '00000000-0000-0000-0000-0000000006a3', 15000, 'fake'),
  ('00000000-0000-0000-0000-0000000006c4', 'ss_pgtap_pilot4', '00000000-0000-0000-0000-0000000006a4', 15000, 'fake'),
  ('00000000-0000-0000-0000-0000000006c5', 'ss_pgtap_pilot5', '00000000-0000-0000-0000-0000000006a5', 15000, 'fake'),
  ('00000000-0000-0000-0000-0000000006c6', 'ss_pgtap_pilot6', '00000000-0000-0000-0000-0000000006a6', 15000, 'fake');
insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo, status, hold_expires_at)
  select ('00000000-0000-0000-0000-0000000006c' || n)::uuid, '00000000-0000-0000-0000-0000000006e1', ('00000000-0000-0000-0000-0000000006a' || n)::uuid,
         0, 1, 8000, 5000, 10000, st, now()
  from (values (3, 'completed'), (4, 'no_show'), (5, 'not_boarded')) v(n, st);
-- e3 (a scheduled instance of b2) has only a requested booking, which must not count
insert into public.trip_instances (id, trip_id, departure_at, seats_offered, status) values
  ('00000000-0000-0000-0000-0000000006e3', '00000000-0000-0000-0000-0000000006b2', '2027-03-10T09:00:00Z', 3, 'scheduled');
insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo, status, hold_expires_at)
  values ('00000000-0000-0000-0000-0000000006c6', '00000000-0000-0000-0000-0000000006e3', '00000000-0000-0000-0000-0000000006a6', 0, 1, 8000, 5000, 10000, 'requested', now());

-- ---------- route_supply ----------
select results_eq(
  $$select instance_id, seats_offered, seats_booked, first_lat, first_lng, last_lat, last_lng
    from public.route_supply('2027-03-10T00:00:00Z', '2027-03-11T00:00:00Z')$$,
  $$values ('00000000-0000-0000-0000-0000000006e1'::uuid, 1, 4, 6.5::float8, 3.37::float8, 6.45::float8, 3.39::float8),
           ('00000000-0000-0000-0000-0000000006e3'::uuid, 3, 0, 6.5::float8, 3.37::float8, 6.45::float8, 3.39::float8)$$,
  'route_supply counts confirmed, not_boarded, completed and no_show but not requested, returns first/last stop, excludes the cancelled instance');
select is((select count(*)::int from public.route_supply('2027-03-10T05:45:01Z', '2027-03-10T09:00:00Z')), 0,
  'route_supply from is inclusive and to is exclusive: a window between departures is empty');
select is((select count(*)::int from public.route_supply('2027-03-10T00:00:00Z', '2027-03-10T05:45:00Z')), 0,
  'route_supply to is exclusive');
select is((select count(*)::int from public.route_supply('2027-03-10T05:45:00Z', '2027-03-10T05:45:01Z')), 1,
  'route_supply from is inclusive');

-- ---------- purge_search_events ----------
insert into public.search_events (searched_at, from_area, to_area, outcome) values
  ('2026-09-29 09:00+00', 'Yaba', 'Marina', 'found'),  -- 6 months and 1 day before 2027-03-31
  ('2026-10-31 09:00+00', 'Yaba', 'Marina', 'none');   -- 5 months before 2027-03-31
select is(public.purge_search_events('2027-03-31 09:00+00'), 1, 'purge_search_events returns the number deleted');
select is((select count(*)::int from public.search_events where searched_at = '2026-10-31 09:00+00'), 1,
  'the row 5 months old is kept');
select is((select count(*)::int from public.search_events), 1, 'only the older row was deleted');

-- ---------- search_trips returns full instances ----------
select results_eq(
  $$select instance_id, seats_left from public.search_trips(6.5, 3.37, 6.45, 3.39,
      '2027-03-10T05:00:00Z', '2027-03-10T06:30:00Z', 2000, null, false, false, '2027-03-09T00:00:00Z', false)$$,
  $$values ('00000000-0000-0000-0000-0000000006e1'::uuid, 0)$$,
  'search_trips returns a full instance with seats_left = 0');

select * from finish();
rollback;
