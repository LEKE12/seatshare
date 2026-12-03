begin;
select plan(93 + 21 + 4 + 2);

insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000003a1', '2348000003001', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000003a2', '2348000003002', 'authenticated', 'authenticated');
insert into public.payments (id, reference, passenger_id, amount_kobo, provider) values
  ('00000000-0000-0000-0000-0000000003c1', 'ss_pgtap_p3_a1', '00000000-0000-0000-0000-0000000003a1', 15000, 'fake');
insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo, credit_kobo) values
  ('00000000-0000-0000-0000-0000000003d1', 'paystack_cash', '00000000-0000-0000-0000-0000000003c1', 15000, 0),
  ('00000000-0000-0000-0000-0000000003d1', 'driver_payable', '00000000-0000-0000-0000-0000000003c1', 0, 15000);

select throws_ok(
  $$delete from public.profiles where id = '00000000-0000-0000-0000-0000000003a1'$$,
  '23503', null, 'deleting a profile with payments is a foreign_key_violation');
select throws_ok(
  $$delete from public.payments where id = '00000000-0000-0000-0000-0000000003c1'$$,
  '23503', null, 'deleting a payment with ledger rows is a foreign_key_violation');

select lives_ok(
  $$select public.anonymise_user('00000000-0000-0000-0000-0000000003a1', now())$$, 'anonymise_user runs');
select is(
  (select first_name || ' ' || last_name || '/' || status::text from public.profiles where id = '00000000-0000-0000-0000-0000000003a1'),
  'Removed User/removed', 'profile is anonymised');
select is((select count(*)::int from public.ledger_entries where payment_id = '00000000-0000-0000-0000-0000000003c1'), 2,
  'ledger rows survive');
select is((select count(*)::int from public.profiles where phone = '+2348000003001'), 0, 'phone freed on the profile');

select ok(not has_function_privilege('anon', 'public.anonymise_user(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.anonymise_user(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.anonymise_user(uuid, timestamptz)', 'execute'), 'anonymise_user is service_role only');
select ok(not has_function_privilege('anon', 'public.stop_user_trips(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.stop_user_trips(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.stop_user_trips(uuid, timestamptz)', 'execute'), 'stop_user_trips is service_role only');

-- Task 2: policy settings, notifications, fake outbox.
insert into public.notifications (user_id, kind, title, body) values
  ('00000000-0000-0000-0000-0000000003a1', 'warning', 'for a1', 'x'),
  ('00000000-0000-0000-0000-0000000003a2', 'warning', 'for a2', 'y');
insert into public.fake_outbox (channel, to_user, body) values ('push', '00000000-0000-0000-0000-0000000003a1', 'z');

select is((select passenger_full_refund_hours::text || '/' || driver_late_cancel_fee_kobo::text || '/' || release_after_minutes::text
  from public.policy_settings), '12/100000/120', 'policy_settings seeded with one row');
select throws_ok($$insert into public.policy_settings (id) values (2)$$, null, null, 'policy_settings is a singleton');
select lives_ok($$insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo)
  values (gen_random_uuid(), 'driver_available', '00000000-0000-0000-0000-0000000003c1', 1),
         (gen_random_uuid(), 'transfers_in_transit', '00000000-0000-0000-0000-0000000003c1', 1)$$, 'new ledger accounts accepted');
select throws_ok($$insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo)
  values (gen_random_uuid(), 'bogus', '00000000-0000-0000-0000-0000000003c1', 1)$$, '23514', null, 'unknown ledger account rejected');

-- Task 3: cancellations.
select throws_ok($$insert into public.ledger_entries (txn_id, account, debit_kobo) values (gen_random_uuid(), 'driver_payable', 1)$$,
  '23514', null, 'driver_payable rows must carry a payment');
select lives_ok($$insert into public.ledger_entries (txn_id, account, driver_id, debit_kobo)
  values (gen_random_uuid(), 'driver_available', '00000000-0000-0000-0000-0000000003a1', 1)$$, 'driver_available rows need no payment');
select ok(not has_function_privilege('anon', 'public.cancel_booking_passenger(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.cancel_booking_passenger(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.cancel_booking_passenger(uuid, uuid, timestamptz)', 'execute'), 'cancel_booking_passenger is service_role only');
select ok(not has_function_privilege('anon', 'public.cancel_instance_driver(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.cancel_instance_driver(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.cancel_instance_driver(uuid, uuid, timestamptz)', 'execute'), 'cancel_instance_driver is service_role only');
select ok(not has_function_privilege('anon', 'public._cancel_instance(uuid, timestamptz, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'public._cancel_instance(uuid, timestamptz, boolean, text)', 'execute')
  and has_function_privilege('service_role', 'public._cancel_instance(uuid, timestamptz, boolean, text)', 'execute'), '_cancel_instance is service_role only');
select ok(not has_function_privilege('anon', 'public._refund_booking(uuid, uuid, bigint, bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public._refund_booking(uuid, uuid, bigint, bigint)', 'execute')
  and has_function_privilege('service_role', 'public._refund_booking(uuid, uuid, bigint, bigint)', 'execute'), '_refund_booking is service_role only');

select ok(not has_function_privilege('anon', 'public.decide_request(uuid, uuid, boolean, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.decide_request(uuid, uuid, boolean, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.decide_request(uuid, uuid, boolean, timestamptz)', 'execute'), 'decide_request is service_role only');
select ok(not has_function_privilege('anon', 'public.expire_requests(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.expire_requests(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.expire_requests(timestamptz)', 'execute'), 'expire_requests is service_role only');
select ok(not has_function_privilege('anon', 'public._pick_boarding_code(uuid, text[])', 'execute')
  and not has_function_privilege('authenticated', 'public._pick_boarding_code(uuid, text[])', 'execute')
  and has_function_privilege('service_role', 'public._pick_boarding_code(uuid, text[])', 'execute'), '_pick_boarding_code is service_role only');
select ok(not has_function_privilege('anon', 'public._assign_boarding_code(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._assign_boarding_code(uuid)', 'execute')
  and has_function_privilege('service_role', 'public._assign_boarding_code(uuid)', 'execute'), '_assign_boarding_code is service_role only');
select is((select column_default from information_schema.columns where table_name = 'trips' and column_name = 'booking_mode'), '''instant''::text', 'trips default to instant booking');
select throws_ok($$insert into public.trips (driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, booking_mode)
  values ('00000000-0000-0000-0000-0000000003a1', 'one_off', '06:45', '2026-12-20', 3, 4000, 'bogus')$$, '23514', null, 'booking_mode is constrained');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a2","role":"authenticated"}';
select is((select title from public.notifications), 'for a2', 'a user reads only their own notifications and nothing else');
select is((select count(*)::int from public.notifications), 1, 'exactly one row visible');
select throws_ok($$select * from public.fake_outbox$$, '42501', null, 'authenticated cannot select fake_outbox');
select throws_ok($$update public.policy_settings set strikes_to_pause = 1$$, '42501', null, 'authenticated cannot update policy_settings');
select throws_ok($$update public.notifications set read_at = now()$$, '42501', null, 'authenticated cannot update notifications');
select is((select count(*)::int from public.policy_settings), 1, 'authenticated can read policy_settings');
select is((select count(*)::int from public.driver_strikes), 0, 'authenticated reads only their own strikes');
select throws_ok($$insert into public.driver_strikes (driver_id, instance_id, tier)
  values ('00000000-0000-0000-0000-0000000003a2', gen_random_uuid(), 'strike')$$, '42501', null, 'authenticated cannot insert strikes');

reset role;
set local role anon;
set local request.jwt.claims = '';
select throws_ok($$select * from public.fake_outbox$$, '42501', null, 'anon cannot select fake_outbox');
select throws_ok($$update public.policy_settings set strikes_to_pause = 1$$, '42501', null, 'anon cannot update policy_settings');
select is((select count(*)::int from public.notifications), 0, 'anon sees no notifications');
reset role;

-- Task 5: trip day.
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000003a4', '2348000003004', 'authenticated', 'authenticated');
insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo) values
  ('00000000-0000-0000-0000-0000000003b1', '00000000-0000-0000-0000-0000000003a4', 'one_off', '06:45', '2026-12-20', 3, 4000);
insert into public.trip_stops (trip_id, position, place_id, name, location, km_from_start_m, minutes_from_start) values
  ('00000000-0000-0000-0000-0000000003b1', 0, 'yaba', 'Yaba', extensions.st_setsrid(extensions.st_makepoint(3.37, 6.5), 4326)::extensions.geography, 0, 0);
insert into public.trip_instances (id, trip_id, departure_at, seats_offered, status) values
  ('00000000-0000-0000-0000-0000000003e1', '00000000-0000-0000-0000-0000000003b1', '2026-12-20T05:45:00Z', 3, 'in_progress');
insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo, status, hold_expires_at)
  values ('00000000-0000-0000-0000-0000000003c1', '00000000-0000-0000-0000-0000000003e1', '00000000-0000-0000-0000-0000000003a1', 0, 0, 1000, 5000, 10000, 'confirmed', now());
insert into public.instance_locations (instance_id, lat, lng, accuracy_m, recorded_at)
  values ('00000000-0000-0000-0000-0000000003e1', 6.5, 3.37, 10, now());
insert into public.boarding_attempts (instance_id, attempted_at, ok) values ('00000000-0000-0000-0000-0000000003e1', now(), false);

select ok(not has_function_privilege('anon', 'public.start_instance(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.start_instance(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.start_instance(uuid, uuid, timestamptz)', 'execute'), 'start_instance is service_role only');
select ok(not has_function_privilege('anon', 'public.record_location(uuid, uuid, float8, float8, int, timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_location(uuid, uuid, float8, float8, int, timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.record_location(uuid, uuid, float8, float8, int, timestamptz, int)', 'execute'), 'record_location is service_role only');
select ok(not has_function_privilege('anon', 'public.board_with_code(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.board_with_code(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.board_with_code(uuid, uuid, text, timestamptz)', 'execute'), 'board_with_code is service_role only');
select ok(not has_function_privilege('anon', 'public.trip_stops_xy(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.trip_stops_xy(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.trip_stops_xy(uuid)', 'execute'), 'trip_stops_xy is service_role only');
select ok(not has_function_privilege('anon', 'public.claim_booking_reminders(timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_booking_reminders(timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.claim_booking_reminders(timestamptz, int)', 'execute'), 'claim_booking_reminders is service_role only');
select ok(not has_function_privilege('anon', 'public.claim_driver_reminders(timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_driver_reminders(timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.claim_driver_reminders(timestamptz, int)', 'execute'), 'claim_driver_reminders is service_role only');

select ok(not has_function_privilege('anon', 'public.arrive_at_stop(uuid, uuid, int, float8, float8, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.arrive_at_stop(uuid, uuid, int, float8, float8, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.arrive_at_stop(uuid, uuid, int, float8, float8, timestamptz)', 'execute'), 'arrive_at_stop is service_role only');
select ok(not has_function_privilege('anon', 'public.mark_no_show(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.mark_no_show(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.mark_no_show(uuid, uuid, timestamptz)', 'execute'), 'mark_no_show is service_role only');
select ok(not has_function_privilege('anon', 'public._end_instance(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._end_instance(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._end_instance(uuid, timestamptz)', 'execute'), '_end_instance is service_role only');
select ok(not has_function_privilege('anon', 'public.end_instance(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.end_instance(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.end_instance(uuid, uuid, timestamptz)', 'execute'), 'end_instance is service_role only');
select ok(not has_function_privilege('anon', 'public.drop_off(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.drop_off(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.drop_off(uuid, uuid, timestamptz)', 'execute'), 'drop_off is service_role only');
select ok(not has_function_privilege('anon', 'public.answer_unconfirmed(uuid, uuid, boolean, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.answer_unconfirmed(uuid, uuid, boolean, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.answer_unconfirmed(uuid, uuid, boolean, timestamptz)', 'execute'), 'answer_unconfirmed is service_role only');
select ok(not has_function_privilege('anon', 'public.complete_unconfirmed(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.complete_unconfirmed(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.complete_unconfirmed(timestamptz)', 'execute'), 'complete_unconfirmed is service_role only');
select ok(not has_function_privilege('anon', 'public.auto_end_instances(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.auto_end_instances(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.auto_end_instances(timestamptz)', 'execute'), 'auto_end_instances is service_role only');
select ok(not has_function_privilege('anon', 'public.cancel_no_show_instances(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.cancel_no_show_instances(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.cancel_no_show_instances(timestamptz)', 'execute'), 'cancel_no_show_instances is service_role only');
select ok(not has_table_privilege('authenticated', 'public.instance_stop_arrivals', 'select')
  and not has_table_privilege('anon', 'public.instance_stop_arrivals', 'select'), 'clients cannot read stop arrivals');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a1","role":"authenticated"}';
select is((select count(*)::int from public.instance_locations), 1, 'a booked passenger reads the live location');
select throws_ok($$insert into public.instance_locations (instance_id, lat, lng, recorded_at)
  values ('00000000-0000-0000-0000-0000000003e1', 1, 1, now())$$, '42501', null, 'authenticated cannot write locations');
select throws_ok($$select * from public.boarding_attempts$$, '42501', null, 'authenticated cannot read boarding_attempts');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a4","role":"authenticated"}';
select is((select count(*)::int from public.instance_locations), 1, 'the trip driver reads the live location');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a2","role":"authenticated"}';
select is((select count(*)::int from public.instance_locations), 0, 'an unrelated user reads no location');
reset role;
set local role anon;
set local request.jwt.claims = '';
select is((select count(*)::int from public.instance_locations), 0, 'anon reads no location');
reset role;
update public.trip_instances set status = 'completed' where id = '00000000-0000-0000-0000-0000000003e1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a1","role":"authenticated"}';
select is((select count(*)::int from public.instance_locations), 0, 'the location is hidden once the instance is no longer in progress');
reset role;

-- Task 7: safety (share links, emergency contacts and alerts).
select ok(not has_function_privilege('anon', 'public.enforce_max_emergency_contacts()', 'execute')
  and not has_function_privilege('authenticated', 'public.enforce_max_emergency_contacts()', 'execute')
  and has_function_privilege('service_role', 'public.enforce_max_emergency_contacts()', 'execute'), 'enforce_max_emergency_contacts is service_role only');
select lives_ok($$insert into public.emergency_contacts (user_id, name, phone) values
  ('00000000-0000-0000-0000-0000000003a1', 'One', '+2348011111111'),
  ('00000000-0000-0000-0000-0000000003a1', 'Two', '+2348022222222'),
  ('00000000-0000-0000-0000-0000000003a1', 'Three', '+2348033333333')$$, 'three contacts are accepted');
select throws_ok($$insert into public.emergency_contacts (user_id, name, phone)
  values ('00000000-0000-0000-0000-0000000003a1', 'Four', '+2348044444444')$$, '23514', null, 'a fourth contact is rejected in SQL');
insert into public.emergency_alerts (id, user_id) values
  ('00000000-0000-0000-0000-0000000003f9', '00000000-0000-0000-0000-0000000003a1');
update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000003a2';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a1","role":"authenticated"}';
select is((select count(*)::int from public.emergency_contacts), 3, 'a user reads their own contacts');
select is((select count(*)::int from public.emergency_alerts where id = '00000000-0000-0000-0000-0000000003f9'), 0, 'a non-admin reads no alerts');
select throws_ok($$insert into public.emergency_contacts (user_id, name, phone)
  values ('00000000-0000-0000-0000-0000000003a1', 'X', '+2348055555555')$$, '42501', null, 'authenticated cannot write contacts');
select throws_ok($$insert into public.emergency_alerts (user_id) values ('00000000-0000-0000-0000-0000000003a1')$$,
  '42501', null, 'authenticated cannot write alerts');
select throws_ok($$select * from public.share_links$$, '42501', null, 'authenticated cannot read share links');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a2","role":"authenticated"}';
select is((select count(*)::int from public.emergency_contacts), 0, 'users cannot read other users contacts');
select is((select count(*)::int from public.emergency_alerts where id = '00000000-0000-0000-0000-0000000003f9'), 1, 'an admin reads alerts');
reset role;
set local role anon;
set local request.jwt.claims = '';
select throws_ok($$select * from public.emergency_alerts$$, '42501', null, 'anon cannot read alerts');
reset role;


-- Task 8: settlement
select ok(not has_function_privilege('anon', 'public.due_releases(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.due_releases(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.due_releases(timestamptz)', 'execute'), 'due_releases is service_role only');
select ok(not has_function_privilege('anon', 'public.release_booking(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.release_booking(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.release_booking(uuid, timestamptz)', 'execute'), 'release_booking is service_role only');
select ok(not has_function_privilege('anon', 'public.refund_balance(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.refund_balance(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.refund_balance(uuid)', 'execute'), 'refund_balance is service_role only');
select ok(not has_function_privilege('anon', 'public.due_refunds(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.due_refunds(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.due_refunds(timestamptz)', 'execute'), 'due_refunds is service_role only');
select ok(not has_function_privilege('anon', 'public.start_refund(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.start_refund(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.start_refund(uuid, text, timestamptz)', 'execute'), 'start_refund is service_role only');
select ok(not has_function_privilege('anon', 'public.record_refund(text, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_refund(text, boolean, text)', 'execute')
  and has_function_privilege('service_role', 'public.record_refund(text, boolean, text)', 'execute'), 'record_refund is service_role only');
select ok(not has_function_privilege('anon', 'public.driver_available_balance(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.driver_available_balance(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.driver_available_balance(uuid)', 'execute'), 'driver_available_balance is service_role only');
select ok(not has_function_privilege('anon', 'public.due_payouts(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.due_payouts(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.due_payouts(timestamptz)', 'execute'), 'due_payouts is service_role only');
select ok(not has_function_privilege('anon', 'public.start_payout(uuid, bigint, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.start_payout(uuid, bigint, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.start_payout(uuid, bigint, text, timestamptz)', 'execute'), 'start_payout is service_role only');
select ok(not has_function_privilege('anon', 'public.finish_payout(uuid, boolean, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.finish_payout(uuid, boolean, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.finish_payout(uuid, boolean, text, timestamptz)', 'execute'), 'finish_payout is service_role only');

select throws_ok($$insert into public.ledger_entries (txn_id, account, debit_kobo)
  values ('00000000-0000-0000-0000-0000000003d9', 'paystack_cash', 100)$$, '23514', null,
  'paystack_cash needs a payment or a payout');

insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000003a3', '2348000003003', 'authenticated', 'authenticated');
insert into public.payouts (driver_id, amount_kobo, transfer_ref, status) values
  ('00000000-0000-0000-0000-0000000003a1', 150000, 'tr_pgtap_a1', 'paid'),
  ('00000000-0000-0000-0000-0000000003a3', 250000, 'tr_pgtap_a3', 'failed');
insert into public.refunds (payment_id, amount_kobo, refund_ref, status) values
  ('00000000-0000-0000-0000-0000000003c1', 100, 'rf_pgtap_1', 'pending');
select throws_ok($$insert into public.refunds (payment_id, amount_kobo, refund_ref, status)
  values ('00000000-0000-0000-0000-0000000003c1', 100, 'rf_pgtap_2', 'weird')$$, '23514', null, 'refund status is checked');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a1","role":"authenticated"}';
select is((select count(*)::int from public.payouts where transfer_ref like 'tr_pgtap_%'), 1, 'a driver reads only their own payouts');
select is((select count(*)::int from public.payouts where driver_id = '00000000-0000-0000-0000-0000000003a3'), 0, 'not another driver''s');
select throws_ok($$update public.payouts set amount_kobo = 1$$, '42501', null, 'authenticated cannot write payouts');
select throws_ok($$select * from public.refunds$$, '42501', null, 'authenticated cannot read refunds');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a2","role":"authenticated"}';
select is((select count(*)::int from public.payouts where transfer_ref like 'tr_pgtap_%'), 2, 'an admin reads all payouts');
reset role;
set local role anon;
set local request.jwt.claims = '';
select is((select count(*)::int from public.payouts), 0, 'anon reads no payouts');
reset role;

select ok(not has_function_privilege('anon', 'public.claim_stale_refunds(timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_stale_refunds(timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.claim_stale_refunds(timestamptz, int)', 'execute'), 'claim_stale_refunds is service_role only');
select ok(not has_function_privilege('anon', 'public.claim_stale_payouts(timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_stale_payouts(timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.claim_stale_payouts(timestamptz, int)', 'execute'), 'claim_stale_payouts is service_role only');
select ok(not has_function_privilege('anon', 'public.ledger_totals()', 'execute')
  and not has_function_privilege('authenticated', 'public.ledger_totals()', 'execute')
  and has_function_privilege('service_role', 'public.ledger_totals()', 'execute'), 'ledger_totals is service_role only');
select ok(not has_function_privilege('anon', 'public.refunds_owed()', 'execute')
  and not has_function_privilege('authenticated', 'public.refunds_owed()', 'execute')
  and has_function_privilege('service_role', 'public.refunds_owed()', 'execute'), 'refunds_owed is service_role only');
select ok(not has_function_privilege('anon', 'public.driver_earnings_totals(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.driver_earnings_totals(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.driver_earnings_totals(uuid)', 'execute'), 'driver_earnings_totals is service_role only');

select ok(not has_function_privilege('anon', 'public.refunds_owed_summary()', 'execute')
  and not has_function_privilege('authenticated', 'public.refunds_owed_summary()', 'execute')
  and has_function_privilege('service_role', 'public.refunds_owed_summary()', 'execute'), 'refunds_owed_summary is service_role only');

-- Task 9: ratings, reports, disputes.
insert into public.ratings (booking_id, rater_id, ratee_id, stars, tags) values
  ((select id from public.bookings where passenger_id = '00000000-0000-0000-0000-0000000003a1'
      and trip_instance_id = '00000000-0000-0000-0000-0000000003e1'),
   '00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000003a4', 5, '{"On time"}');
select throws_ok($$insert into public.ratings (booking_id, rater_id, ratee_id, stars, tags)
  values ((select id from public.bookings where passenger_id = '00000000-0000-0000-0000-0000000003a1'
             and trip_instance_id = '00000000-0000-0000-0000-0000000003e1'),
          '00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000003a4', 4, '{}')$$,
  '23505', null, 'one rating per booking and rater');
select throws_ok($$insert into public.ratings (booking_id, rater_id, ratee_id, stars, tags)
  values ((select id from public.bookings where passenger_id = '00000000-0000-0000-0000-0000000003a1'
             and trip_instance_id = '00000000-0000-0000-0000-0000000003e1'),
          '00000000-0000-0000-0000-0000000003a4', '00000000-0000-0000-0000-0000000003a1', 4, '{"Wizard"}')$$,
  '23514', null, 'tags outside both role lists are rejected');
insert into public.reports (reporter_id, reported_user_id, reason, details) values
  ('00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000003a4', 'safety', 'pgtap one'),
  ('00000000-0000-0000-0000-0000000003a3', '00000000-0000-0000-0000-0000000003a4', 'harassment', 'pgtap two');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a1","role":"authenticated"}';
select is((select count(*)::int from public.ratings), 1, 'a rater reads their rating');
select is((select count(*)::int from public.reports where details like 'pgtap %'), 1, 'a reporter reads only their own report');
select throws_ok($$insert into public.reports (reporter_id, reported_user_id, reason)
  values ('00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-0000000003a4', 'other')$$, '42501', null, 'authenticated cannot write reports');
select throws_ok($$update public.ratings set stars = 1$$, '42501', null, 'authenticated cannot write ratings');
select throws_ok($$select * from public.profile_stats$$, '42501', null, 'authenticated cannot read profile_stats');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a4","role":"authenticated"}';
select is((select count(*)::int from public.ratings), 1, 'the ratee reads the rating');
select is((select count(*)::int from public.reports where details like 'pgtap %'), 0, 'the reported user reads no reports about them');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a3","role":"authenticated"}';
select is((select count(*)::int from public.ratings), 0, 'a third party reads no ratings');
select is((select count(*)::int from public.reports where details like 'pgtap %'), 1, 'another reporter reads only their own report');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003a2","role":"authenticated"}';
select ok((select count(*)::int from public.ratings) >= 1, 'an admin reads ratings');
select is((select count(*)::int from public.reports where details like 'pgtap %'), 2, 'an admin reads all reports');
reset role;
set local role anon;
set local request.jwt.claims = '';
select is((select count(*)::int from public.ratings), 0, 'anon reads no ratings');
select throws_ok($$select * from public.profile_stats$$, '42501', null, 'anon cannot read profile_stats');
reset role;
select ok(has_table_privilege('service_role', 'public.profile_stats', 'select'), 'service_role reads profile_stats');

select ok(not has_function_privilege('anon', 'public.rate_booking(uuid, uuid, int, text, text[], timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.rate_booking(uuid, uuid, int, text, text[], timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.rate_booking(uuid, uuid, int, text, text[], timestamptz)', 'execute'), 'rate_booking is service_role only');
select ok(not has_function_privilege('anon', 'public.report_problem(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.report_problem(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.report_problem(uuid, uuid, text, timestamptz)', 'execute'), 'report_problem is service_role only');
select ok(not has_function_privilege('anon', 'public.resolve_dispute(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.resolve_dispute(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.resolve_dispute(uuid, uuid, text, timestamptz)', 'execute'), 'resolve_dispute is service_role only');
select ok(not has_function_privilege('anon', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute')
  and has_function_privilege('service_role', 'public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz, boolean)', 'execute'), 'search_trips stays service_role only');
select ok(not has_function_privilege('anon', 'public.instance_detail(uuid, int, int, uuid, boolean, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.instance_detail(uuid, int, int, uuid, boolean, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.instance_detail(uuid, int, int, uuid, boolean, timestamptz)', 'execute'), 'instance_detail stays service_role only');

select ok(not has_function_privilege('anon', 'public.set_user_status(uuid, uuid, text, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.set_user_status(uuid, uuid, text, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.set_user_status(uuid, uuid, text, text, timestamptz)', 'execute'), 'set_user_status is service_role only');
select ok(not has_function_privilege('anon', 'public._is_active_admin(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._is_active_admin(uuid)', 'execute')
  and has_function_privilege('service_role', 'public._is_active_admin(uuid)', 'execute'), '_is_active_admin is service_role only');
update public.profiles set is_admin = true, status = 'paused' where id = '00000000-0000-0000-0000-0000000003a3';
select is(public._is_active_admin('00000000-0000-0000-0000-0000000003a3'), false, 'a paused admin is not an active admin');
select throws_ok($$select public.set_user_status('00000000-0000-0000-0000-0000000003a3', '00000000-0000-0000-0000-0000000003a1', 'pause', 'x', now())$$,
  'P0001', 'NOT_ADMIN', 'a paused admin cannot moderate');

-- Final review fixes (20261220000015).
select ok(not has_function_privilege('anon', 'public._cancel_paused_driver_instances(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._cancel_paused_driver_instances(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._cancel_paused_driver_instances(uuid, timestamptz)', 'execute'),
  '_cancel_paused_driver_instances is service_role only');
select ok(exists (select 1 from pg_constraint where conname = 'trip_instances_cancel_reason_check'
  and pg_get_constraintdef(oid) like '%driver_paused%' and pg_get_constraintdef(oid) like '%lapsed%'),
  'trip_instances.cancel_reason allows only known reasons, including driver_paused and lapsed');

select * from finish();
rollback;
