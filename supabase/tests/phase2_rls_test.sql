begin;
select plan(16);

insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', '2348000001001', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a2', '2348000001002', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a3', '2348000001003', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a4', '2348000001004', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a5', '2348000001005', 'authenticated', 'authenticated');
-- a1 unverified, a2 verified male, a3 verified female (driver), a4 verified female (passenger)
update public.profiles set gender = 'male', verification_status = 'verified' where id in
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a5');
update public.profiles set gender = 'female', verification_status = 'verified' where id in
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a4');
insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, women_only) values
  ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-0000000000a3', 'one_off', '06:45', '2026-12-20', 3, 4000, false),
  ('00000000-0000-0000-0000-00000000b002', '00000000-0000-0000-0000-0000000000a3', 'one_off', '07:45', '2026-12-20', 3, 4000, true);
-- b003: stopped public trip by a3; b004: women-only trip by a5, a male driver (not eligible via is_verified_woman)
insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, women_only, status) values
  ('00000000-0000-0000-0000-00000000b003', '00000000-0000-0000-0000-0000000000a3', 'one_off', '08:45', '2026-12-20', 3, 4000, false, 'stopped'),
  ('00000000-0000-0000-0000-00000000b004', '00000000-0000-0000-0000-0000000000a5', 'one_off', '09:45', '2026-12-20', 3, 4000, true, 'active');
insert into public.trip_stops (trip_id, position, place_id, name, location, km_from_start_m, minutes_from_start) values
  ('00000000-0000-0000-0000-00000000b001', 0, 'yaba', 'Yaba', extensions.st_setsrid(extensions.st_makepoint(3.37, 6.5), 4326)::extensions.geography, 0, 0),
  ('00000000-0000-0000-0000-00000000b002', 0, 'yaba', 'Yaba', extensions.st_setsrid(extensions.st_makepoint(3.37, 6.5), 4326)::extensions.geography, 0, 0);
insert into public.trip_instances (trip_id, departure_at, seats_offered) values
  ('00000000-0000-0000-0000-00000000b001', '2026-12-20T05:45:00Z', 3),
  ('00000000-0000-0000-0000-00000000b002', '2026-12-20T06:45:00Z', 3);

-- 1. seeded row
select results_eq(
  $$select rate_per_km_kobo, band_min_pct, band_max_pct, rounding_kobo, min_seat_price_kobo,
           booking_fee_kobo, search_radius_m, hold_minutes from public.pricing_settings where id = 1$$,
  $$values (4000, 70, 120, 5000, 5000, 10000, 2000, 15)$$,
  'pricing_settings seeded'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

-- 2. authenticated cannot update
select results_eq(
  $$with u as (update public.pricing_settings set rate_per_km_kobo = 1 returning 1) select count(*)::int from u$$,
  array[0], 'authenticated cannot update pricing_settings');

-- 3. authenticated can select
select results_eq($$select count(*)::int from public.pricing_settings$$, array[1], 'authenticated can select');

reset role;
set local role anon;
set local request.jwt.claims = '';

-- 4. anon can select
select results_eq($$select count(*)::int from public.pricing_settings$$, array[1], 'anon can select');

-- 5. anon sees only the public trip (and its stops and instances)
select results_eq($$select id::text from public.trips$$, array['00000000-0000-0000-0000-00000000b001'], 'anon sees the public trip only');
select results_eq($$select count(*)::int from public.trip_stops$$, array[1], 'anon sees only public trip stops');
select results_eq($$select count(*)::int from public.trip_instances$$, array[1], 'anon sees only public trip instances');
select results_eq($$select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b003'$$, array[0], 'anon does not see a stopped trip');
select results_eq($$select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b004'$$, array[0], 'anon does not see women-only trip of a male driver');

reset role;
-- 6. verified male does not see the women-only trip
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
select results_eq($$select count(*)::int from public.trips$$, array[1], 'verified male does not see women-only trip');

-- 7. verified female sees both
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}';
select results_eq($$select count(*)::int from public.trips$$, array[3], 'verified female sees women-only trips');

-- 8. driver sees own women-only trip and its instances
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}';
select results_eq($$select count(*)::int from public.trip_instances$$, array[2], 'driver sees own trips instances');

select results_eq($$select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b003'$$, array[1], 'driver sees own stopped trip');

-- 8b. a male driver sees own women-only trip (driver clause, not is_verified_woman)
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}';
select results_eq($$select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b004'$$, array[1], 'male driver sees own women-only trip');

-- 8c. a verified woman does not see a stopped trip she does not drive
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}';
select results_eq($$select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b003'$$, array[0], 'verified woman does not see stopped trip');

-- 9. authenticated cannot insert into trips
select throws_ok(
  $$insert into public.trips (driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo)
    values ('00000000-0000-0000-0000-0000000000a3', 'one_off', '06:45', '2026-12-20', 3, 4000)$$,
  '42501', null, 'authenticated cannot insert into trips');

select * from finish();
rollback;
