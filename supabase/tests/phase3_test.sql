begin;
select plan(35);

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
select throws_ok($$update public.trips set booking_mode = 'bogus'$$, null, null, 'booking_mode is constrained');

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

select * from finish();
rollback;
