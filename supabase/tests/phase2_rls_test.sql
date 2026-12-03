begin;
select plan(48);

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
-- bookings fixtures: a4 has a booking (own payment) on b001's instance; a2 has one too; a3 drives b001
insert into public.payments (id, reference, passenger_id, amount_kobo, provider) values
  ('00000000-0000-0000-0000-00000000c001', 'ss_pgtap_a4', '00000000-0000-0000-0000-0000000000a4', 15000, 'fake'),
  ('00000000-0000-0000-0000-00000000c002', 'ss_pgtap_a2', '00000000-0000-0000-0000-0000000000a2', 15000, 'fake');
insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo, hold_expires_at)
  select '00000000-0000-0000-0000-00000000c001', i.id, '00000000-0000-0000-0000-0000000000a4', 0, 0, 1000, 5000, 10000, now() + interval '15 minutes'
  from public.trip_instances i where i.trip_id = '00000000-0000-0000-0000-00000000b001';
insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo, hold_expires_at)
  select '00000000-0000-0000-0000-00000000c002', i.id, '00000000-0000-0000-0000-0000000000a2', 0, 0, 1000, 5000, 10000, now() + interval '15 minutes'
  from public.trip_instances i where i.trip_id = '00000000-0000-0000-0000-00000000b001';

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

-- 10. a passenger sees only their own payments and bookings
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}';
select results_eq($$select reference from public.payments$$, array['ss_pgtap_a4'], 'passenger sees own payment only');
select results_eq($$select passenger_id::text from public.bookings$$, array['00000000-0000-0000-0000-0000000000a4'], 'passenger sees own booking only');

-- 11. the driver sees bookings on own trip (both passengers), but no payments
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}';
select results_eq($$select count(*)::int from public.bookings$$, array[2], 'driver sees bookings on own trip');
select results_eq($$select count(*)::int from public.payments$$, array[0], 'driver does not see payments');

-- 12. another user's bookings are invisible; clients cannot write
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}';
select results_eq($$select count(*)::int from public.bookings$$, array[0], 'unrelated user sees no bookings');
select throws_ok(
  $$insert into public.payments (reference, passenger_id, amount_kobo, provider) values ('ss_x', '00000000-0000-0000-0000-0000000000a5', 1, 'fake')$$,
  '42501', null, 'authenticated cannot insert payments');

reset role;
-- 13. anon and authenticated cannot execute the service-only functions
select is(has_function_privilege('anon', 'public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb)', 'execute'), false, 'anon cannot execute create_booking_hold');
select is(has_function_privilege('authenticated', 'public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb)', 'execute'), false, 'authenticated cannot execute create_booking_hold');
select is(
  has_function_privilege('anon', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute')
  or has_function_privilege('authenticated', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute')
  or has_function_privilege('anon', 'public.instance_detail(uuid, int, int, uuid, boolean, timestamptz)', 'execute')
  or has_function_privilege('authenticated', 'public.instance_detail(uuid, int, int, uuid, boolean, timestamptz)', 'execute'),
  false, 'anon and authenticated cannot execute search_trips or instance_detail');

select is(has_function_privilege('anon', 'public.confirm_payment(text, bigint, timestamptz)', 'execute'), false, 'anon cannot execute confirm_payment');
select is(has_function_privilege('authenticated', 'public.confirm_payment(text, bigint, timestamptz)', 'execute'), false, 'authenticated cannot execute confirm_payment');
select is(has_function_privilege('anon', 'public.mark_payment_failed(text)', 'execute'), false, 'anon cannot execute mark_payment_failed');
select is(has_function_privilege('authenticated', 'public.mark_payment_failed(text)', 'execute'), false, 'authenticated cannot execute mark_payment_failed');
select is(has_table_privilege('anon', 'public.ledger_entries', 'select'), false, 'anon cannot select ledger_entries');
select is(has_table_privilege('authenticated', 'public.ledger_entries', 'select'), false, 'authenticated cannot select ledger_entries');
select is(has_table_privilege('anon', 'public.fake_payment_charges', 'select'), false, 'anon cannot select fake_payment_charges');
select is(has_table_privilege('authenticated', 'public.fake_payment_charges', 'select'), false, 'authenticated cannot select fake_payment_charges');

-- Chat: participants read, others do not, nobody writes from the client
insert into public.conversations (id, trip_id, passenger_id, driver_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a3');
insert into public.messages (conversation_id, sender_id, body) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000a4', 'hello');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}';
select is((select count(*)::int from public.messages), 1, 'passenger reads the conversation messages');
select is((select count(*)::int from public.conversations), 1, 'passenger reads the conversation');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}';
select is((select count(*)::int from public.messages), 1, 'driver reads the conversation messages');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
select is((select count(*)::int from public.messages), 0, 'non-participant reads no messages');
select is((select count(*)::int from public.conversations), 0, 'non-participant reads no conversations');
select throws_ok(
  $$insert into public.messages (conversation_id, sender_id, body) values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000a2', 'hi')$$,
  '42501', null, 'authenticated cannot insert messages');
reset role;

select is(has_function_privilege('anon', 'public.chat_flagged_senders(timestamptz, timestamptz, int)', 'execute')
  or has_function_privilege('authenticated', 'public.chat_flagged_senders(timestamptz, timestamptz, int)', 'execute'), false, 'clients cannot execute chat_flagged_senders');
select is(has_function_privilege('anon', 'public.chat_last_messages(uuid[])', 'execute')
  or has_function_privilege('authenticated', 'public.chat_last_messages(uuid[])', 'execute'), false, 'clients cannot execute chat_last_messages');
select is(has_function_privilege('anon', 'public.can_view_trip(uuid, uuid)', 'execute')
  or has_function_privilege('authenticated', 'public.can_view_trip(uuid, uuid)', 'execute'), false, 'clients cannot execute can_view_trip');
select is(has_table_privilege('authenticated', 'public.messages', 'insert'), false, 'authenticated has no insert privilege on messages');

-- Paused driver: public trip invisible to others, still visible to the driver
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000000a6', '2348000001006', 'authenticated', 'authenticated');
update public.profiles set gender = 'male', verification_status = 'verified', status = 'paused' where id = '00000000-0000-0000-0000-0000000000a6';
insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, women_only, status) values
  ('00000000-0000-0000-0000-00000000b006', '00000000-0000-0000-0000-0000000000a6', 'one_off', '10:45', '2026-12-20', 3, 4000, false, 'active');
set local role anon;
select is((select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b006'), 0, 'anon cannot see a paused driver''s public trip');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}';
select is((select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b006'), 0, 'verified woman cannot see a paused driver''s public trip');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a6","role":"authenticated"}';
select is((select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000b006'), 1, 'paused driver still sees own trip');
reset role;

select is(has_function_privilege('anon', 'public.post_trip(jsonb)', 'execute'), false, 'anon cannot execute post_trip');
select is(has_function_privilege('authenticated', 'public.post_trip(jsonb)', 'execute'), false, 'authenticated cannot execute post_trip');

select * from finish();
rollback;
