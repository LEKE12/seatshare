begin;
select plan(8);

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

select * from finish();
rollback;
