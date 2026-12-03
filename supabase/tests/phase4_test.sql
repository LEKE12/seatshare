begin;
select plan(119);

insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000004a1', '2348000004001', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000004a2', '2348000004002', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000004a3', '2348000004003', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000004a4', '2348000004004', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000004a5', '2348000004005', 'authenticated', 'authenticated');
-- a1 company admin of Acme, a2 staff of Acme, a3 staff of Beta, a4 no company, a5 platform admin.
update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000004a5';
insert into public.companies (id, name, billing_mode, monthly_fee_kobo) values
  ('00000000-0000-0000-0000-0000000004c1', 'Acme', 'invoice', 0),
  ('00000000-0000-0000-0000-0000000004c2', 'Beta', 'prepaid', 0);
insert into public.company_subsidy_rules (company_id, kind) values
  ('00000000-0000-0000-0000-0000000004c1', 'none'), ('00000000-0000-0000-0000-0000000004c2', 'full');
insert into public.company_members (company_id, user_id, role, joined_via) values
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004a1', 'admin', 'admin'),
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004a2', 'staff', 'code'),
  ('00000000-0000-0000-0000-0000000004c2', '00000000-0000-0000-0000-0000000004a3', 'staff', 'code');

select ok(not has_function_privilege('anon', 'public.admin_create_company(uuid, text, text[], text, bigint, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_create_company(uuid, text, text[], text, bigint, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.admin_create_company(uuid, text, text[], text, bigint, timestamptz)', 'execute'),
  'admin_create_company is service_role only');
select ok(not has_function_privilege('anon', 'public.admin_set_company_admin(uuid, uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_set_company_admin(uuid, uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.admin_set_company_admin(uuid, uuid, uuid, timestamptz)', 'execute'),
  'admin_set_company_admin is service_role only');
select ok(not has_function_privilege('anon', 'public.admin_set_subsidy_rule(uuid, uuid, jsonb, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_set_subsidy_rule(uuid, uuid, jsonb, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.admin_set_subsidy_rule(uuid, uuid, jsonb, timestamptz)', 'execute'),
  'admin_set_subsidy_rule is service_role only');

select ok(not has_function_privilege('anon', 'public._new_invite_code()', 'execute')
  and not has_function_privilege('authenticated', 'public._new_invite_code()', 'execute')
  and has_function_privilege('service_role', 'public._new_invite_code()', 'execute'), '_new_invite_code is service_role only');
select ok(not has_function_privilege('anon', 'public._my_company_ids()', 'execute')
  and has_function_privilege('authenticated', 'public._my_company_ids()', 'execute'), '_my_company_ids not callable by anon');
select ok(not has_function_privilege('anon', 'public._my_admin_company_ids()', 'execute')
  and has_function_privilege('authenticated', 'public._my_admin_company_ids()', 'execute'), '_my_admin_company_ids not callable by anon');
select matches(public._new_invite_code(), '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$', 'invite code shape');

select throws_ok(
  $$insert into public.company_members (company_id, user_id, role, joined_via) values
    ('00000000-0000-0000-0000-0000000004c2', '00000000-0000-0000-0000-0000000004a2', 'staff', 'code')$$,
  '23505', null, 'one active membership per user');

select ok(not has_function_privilege('anon', 'public.company_rides_report(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_rides_report(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.company_rides_report(uuid, text, timestamptz)', 'execute'), 'company_rides_report is service_role only');
select ok(not has_function_privilege('anon', 'public.company_usage_by_staff(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_usage_by_staff(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.company_usage_by_staff(uuid, text, timestamptz)', 'execute'), 'company_usage_by_staff is service_role only');
select ok(not has_function_privilege('anon', 'public.company_open_invoices_due(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_open_invoices_due(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.company_open_invoices_due(uuid)', 'execute'), 'company_open_invoices_due is service_role only');
select ok(not has_function_privilege('anon', 'public.company_month_summary(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_month_summary(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.company_month_summary(uuid, text, timestamptz)', 'execute'), 'company_month_summary is service_role only');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a2","role":"authenticated"}';
select results_eq($$select name from public.companies$$, array['Acme'], 'staff reads own company only');
select results_eq($$select company_id::text from public.company_subsidy_rules$$, array['00000000-0000-0000-0000-0000000004c1'], 'staff reads own rule only');
select results_eq($$select user_id::text from public.company_members$$, array['00000000-0000-0000-0000-0000000004a2'], 'staff sees only their own membership');
select throws_ok($$update public.companies set name = 'X'$$, '42501', null, 'staff cannot write companies');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.company_members), 2, 'company admin sees all members of own company');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a4","role":"authenticated"}';
select is((select count(*)::int from public.companies) + (select count(*)::int from public.company_members), 0, 'non-member sees nothing');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a5","role":"authenticated"}';
select is((select count(*)::int from public.companies where id::text like '00000000-0000-0000-0000-0000000004c%'), 2, 'platform admin sees all companies');
select is((select count(*)::int from public.company_members where company_id::text like '00000000-0000-0000-0000-0000000004c%'), 3, 'platform admin sees all members');

reset role;
update public.company_members set status = 'removed', removed_at = now()
  where user_id = '00000000-0000-0000-0000-0000000004a2';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a2","role":"authenticated"}';
select is((select count(*)::int from public.companies), 0, 'removed member loses read access to the company');

reset role;
-- Task 2: joining, invites, removal.
update public.profiles set verification_status = 'verified'
  where id in ('00000000-0000-0000-0000-0000000004a1', '00000000-0000-0000-0000-0000000004a2', '00000000-0000-0000-0000-0000000004a3', '00000000-0000-0000-0000-0000000004a5');
update public.companies set invite_code = 'ACMECODE', email_domains = '{acme.test}' where id = '00000000-0000-0000-0000-0000000004c1';

select ok(not has_function_privilege('anon', 'public._assert_can_join(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._assert_can_join(uuid)', 'execute')
  and has_function_privilege('service_role', 'public._assert_can_join(uuid)', 'execute'), '_assert_can_join is service_role only');
select ok(not has_function_privilege('anon', 'public._join_company(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._join_company(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._join_company(uuid, uuid, text, timestamptz)', 'execute'), '_join_company is service_role only');
select ok(not has_function_privilege('anon', 'public.join_with_code(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.join_with_code(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.join_with_code(uuid, text, timestamptz)', 'execute'), 'join_with_code is service_role only');
select ok(not has_function_privilege('anon', 'public.start_email_join(uuid, text, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.start_email_join(uuid, text, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.start_email_join(uuid, text, text, timestamptz)', 'execute'), 'start_email_join is service_role only');
select ok(not has_function_privilege('anon', 'public.finish_email_join(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.finish_email_join(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.finish_email_join(uuid, text, timestamptz)', 'execute'), 'finish_email_join is service_role only');
select ok(not has_function_privilege('anon', 'public.create_invite(uuid, text, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.create_invite(uuid, text, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.create_invite(uuid, text, text, timestamptz)', 'execute'), 'create_invite is service_role only');
select ok(not has_function_privilege('anon', 'public.accept_invite(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.accept_invite(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.accept_invite(uuid, text, timestamptz)', 'execute'), 'accept_invite is service_role only');
select ok(not has_function_privilege('anon', 'public.remove_member(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.remove_member(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.remove_member(uuid, uuid, timestamptz)', 'execute'), 'remove_member is service_role only');
select ok(not has_function_privilege('anon', 'public.leave_company(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.leave_company(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.leave_company(uuid, timestamptz)', 'execute'), 'leave_company is service_role only');
select ok(not has_table_privilege('authenticated', 'public.company_email_codes', 'select')
  and not has_table_privilege('anon', 'public.company_email_codes', 'select'), 'company_email_codes is service only');

select throws_ok($$select public.join_with_code('00000000-0000-0000-0000-0000000004a4', 'ACMECODE', '2026-12-30 09:00+00')$$,
  'P0001', 'NOT_VERIFIED', 'an unverified user cannot join');
update public.profiles set verification_status = 'verified' where id = '00000000-0000-0000-0000-0000000004a4';
select throws_ok($$select public.join_with_code('00000000-0000-0000-0000-0000000004a4', 'NOPE', '2026-12-30 09:00+00')$$,
  'P0001', 'BAD_CODE', 'an unknown code is refused');
select is(public.join_with_code('00000000-0000-0000-0000-0000000004a4', ' acmecode ', '2026-12-30 09:00+00'),
  '00000000-0000-0000-0000-0000000004c1'::uuid, 'a verified user joins with the code (case and spaces ignored)');
select is((select joined_via || '/' || role from public.company_members where user_id = '00000000-0000-0000-0000-0000000004a4'),
  'code/staff', 'joined as staff via code');
select throws_ok($$select public.join_with_code('00000000-0000-0000-0000-0000000004a4', 'ACMECODE', '2026-12-30 09:00+00')$$,
  'P0001', 'IN_COMPANY', 'a member cannot join again');
select throws_ok($$select public.create_invite('00000000-0000-0000-0000-0000000004a4', 'x@gmail.com', 'h1', '2026-12-30 09:00+00')$$,
  'P0001', 'NOT_COMPANY_ADMIN', 'staff cannot invite');
select lives_ok($$select public.create_invite('00000000-0000-0000-0000-0000000004a1', 'X@Gmail.com', 'h1', '2026-12-30 09:00+00')$$,
  'a company admin can invite');
select is(public.start_email_join('00000000-0000-0000-0000-0000000004a2', 'a2@Acme.test', 'goodhash', '2026-12-30 09:00+00'),
  '00000000-0000-0000-0000-0000000004c1'::uuid, 'a removed member can start an email join');
select is(public.finish_email_join('00000000-0000-0000-0000-0000000004a2', 'badhash', '2026-12-30 09:01+00'), null::uuid,
  'a wrong code returns NULL');
select is((select wrong_tries from public.company_email_codes where user_id = '00000000-0000-0000-0000-0000000004a2'), 1,
  'the wrong try is counted (not rolled back)');
select throws_ok($$select public.remove_member('00000000-0000-0000-0000-0000000004a1', '00000000-0000-0000-0000-0000000004a1', '2026-12-30 09:00+00')$$,
  'P0001', 'SELF', 'an admin cannot remove themselves');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.company_invites), 1, 'company admin reads own company invites');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a3","role":"authenticated"}';
select is((select count(*)::int from public.company_invites), 0, 'another company''s staff sees no invites');
reset role;
set local role anon;
set local request.jwt.claims = '';
select throws_ok($$select * from public.companies$$, '42501', null, 'anon cannot read companies');

-- Task 3: group trips.
reset role;
select ok(not has_function_privilege('anon', 'public._is_company_member(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._is_company_member(uuid, uuid)', 'execute')
  and has_function_privilege('service_role', 'public._is_company_member(uuid, uuid)', 'execute'), '_is_company_member is service_role only');
select ok(not has_function_privilege('public', 'public._i_am_company_trip_viewer(uuid)', 'execute')
  and has_function_privilege('anon', 'public._i_am_company_trip_viewer(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public._i_am_company_trip_viewer(uuid)', 'execute')
  and has_function_privilege('service_role', 'public._i_am_company_trip_viewer(uuid)', 'execute'), '_i_am_company_trip_viewer is for the trips policy only');
select is(public._is_company_member('00000000-0000-0000-0000-0000000004a4', '00000000-0000-0000-0000-0000000004c1'), true, 'an active member is a member');
select is(public._is_company_member('00000000-0000-0000-0000-0000000004a2', '00000000-0000-0000-0000-0000000004c1'), false, 'a removed member is not');

insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, visibility, company_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000004a1', 'one_off', '06:45', '2026-12-31', 3, 4000, 'group', '00000000-0000-0000-0000-0000000004c1'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000004a1', 'one_off', '06:45', '2026-12-31', 3, 4000, 'both', '00000000-0000-0000-0000-0000000004c1');
select throws_ok($$insert into public.trips (driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, visibility)
  values ('00000000-0000-0000-0000-0000000004a1', 'one_off', '06:45', '2026-12-31', 3, 4000, 'group')$$,
  '23514', null, 'a group trip needs a company');
select throws_ok($$insert into public.trips (driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, company_id)
  values ('00000000-0000-0000-0000-0000000004a1', 'one_off', '06:45', '2026-12-31', 3, 4000, '00000000-0000-0000-0000-0000000004c1')$$,
  '23514', null, 'a public trip has no company');
select throws_ok($$select public.post_trip(jsonb_build_object('trip', jsonb_build_object(
  'driver_id', '00000000-0000-0000-0000-0000000004a2', 'visibility', 'group', 'company_id', '00000000-0000-0000-0000-0000000004c1'),
  'stops', '[]'::jsonb, 'instances', '[]'::jsonb))$$, 'P0001', 'NOT_MEMBER', 'post_trip refuses a non-member group trip');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a4","role":"authenticated"}';
select is((select count(*)::int from public.trips where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002')), 2,
  'a member sees group and both trips');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a3","role":"authenticated"}';
select results_eq($$select id::text from public.trips where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002')$$,
  array['00000000-0000-0000-0000-00000000d002'], 'another company''s staff sees only the both trip');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a2","role":"authenticated"}';
select is((select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000d001'), 0, 'a removed member does not see the group trip');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.trips where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002')), 2,
  'the driver keeps seeing their own group trip');
reset role;
set local role anon;
set local request.jwt.claims = '';
select results_eq($$select id::text from public.trips where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002')$$,
  array['00000000-0000-0000-0000-00000000d002'], 'anon sees only the both trip');
reset role;
select is(public.can_view_trip('00000000-0000-0000-0000-0000000004a3', '00000000-0000-0000-0000-00000000d001'), false, 'can_view_trip hides a group trip from a non-member');
select is(public.can_view_trip('00000000-0000-0000-0000-0000000004a4', '00000000-0000-0000-0000-00000000d001'), true, 'can_view_trip shows it to a member');

-- A trip's company audience needs its driver to still be a member (a2 was removed).
insert into public.trips (id, driver_id, kind, departure_time, one_off_date, seats_offered, rate_per_km_kobo, visibility, company_id) values
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000004a2', 'one_off', '06:45', '2026-12-31', 3, 4000, 'group', '00000000-0000-0000-0000-0000000004c1'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-0000000004a2', 'one_off', '06:45', '2026-12-31', 3, 4000, 'both', '00000000-0000-0000-0000-0000000004c1');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a4","role":"authenticated"}';
select is((select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000d003'), 0, 'a member does not see the group trip of a driver who left');
select is((select count(*)::int from public.trips where id = '00000000-0000-0000-0000-00000000d004'), 1, 'the both trip of a driver who left stays public');
reset role;

-- Task 4: subsidy at booking.
select ok(not has_function_privilege('anon', 'public.company_subsidy_used(uuid, uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_subsidy_used(uuid, uuid, text)', 'execute')
  and has_function_privilege('service_role', 'public.company_subsidy_used(uuid, uuid, text)', 'execute'), 'company_subsidy_used is service_role only');
select ok(not has_function_privilege('anon', 'public.company_subsidy_used_at(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_subsidy_used_at(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.company_subsidy_used_at(uuid, uuid, text, timestamptz)', 'execute'), 'company_subsidy_used_at is service_role only');
select ok(not has_function_privilege('anon', 'public.company_prepaid_available(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_prepaid_available(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.company_prepaid_available(uuid)', 'execute'), 'company_prepaid_available is service_role only');
select ok(not has_function_privilege('anon', 'public.company_prepaid_available_at(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.company_prepaid_available_at(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.company_prepaid_available_at(uuid, timestamptz)', 'execute'), 'company_prepaid_available_at is service_role only');
select ok(not has_function_privilege('anon', 'public.confirm_free_booking(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.confirm_free_booking(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.confirm_free_booking(uuid, timestamptz)', 'execute'), 'confirm_free_booking is service_role only');
select ok(not has_function_privilege('anon', 'public._subsidy_still_fits(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._subsidy_still_fits(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._subsidy_still_fits(uuid, timestamptz)', 'execute'), '_subsidy_still_fits is service_role only');
select ok(not has_function_privilege('anon', 'public._subsidy_max(public.company_subsidy_rules, bigint, int, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public._subsidy_max(public.company_subsidy_rules, bigint, int, text, text)', 'execute')
  and has_function_privilege('service_role', 'public._subsidy_max(public.company_subsidy_rules, bigint, int, text, text)', 'execute'), '_subsidy_max is service_role only');
select throws_ok($$insert into public.payments (reference, passenger_id, amount_kobo, provider)
  values ('pg_free_fake', '00000000-0000-0000-0000-0000000004a4', 0, 'fake')$$, '23514', null, 'a 0 payment must use provider none');
select throws_ok($$insert into public.payments (reference, passenger_id, amount_kobo, provider)
  values ('pg_paid_none', '00000000-0000-0000-0000-0000000004a4', 100, 'none')$$, '23514', null, 'provider none is only for 0 payments');
select lives_ok($$insert into public.payments (reference, passenger_id, amount_kobo, provider)
  values ('pg_free_none', '00000000-0000-0000-0000-0000000004a4', 0, 'none')$$, 'a 0 payment with provider none is allowed');
select throws_ok($$insert into public.ledger_entries (txn_id, account, credit_kobo) values (gen_random_uuid(), 'company_prepaid', 100)$$,
  '23514', null, 'company ledger rows need a company');
select is(public._subsidy_max(row('00000000-0000-0000-0000-0000000004c1', 'percent', null, 50, null, array[1,2,3,4,5], null, now())::public.company_subsidy_rules,
  65000, 3, 'a', 'b'), 32500::bigint, '_subsidy_max: percent on an allowed day');
select is(public._subsidy_max(row('00000000-0000-0000-0000-0000000004c1', 'full', null, null, null, array[1,2,3,4,5], null, now())::public.company_subsidy_rules,
  65000, 6, 'a', 'b'), 0::bigint, '_subsidy_max: nothing on a Saturday outside allowed days');
select ok(not has_function_privilege('anon', 'public._subsidy_charged(text, timestamptz, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._subsidy_charged(text, timestamptz, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._subsidy_charged(text, timestamptz, timestamptz)', 'execute'), '_subsidy_charged is service_role only');
select ok(not has_function_privilege('anon', 'public._grantable(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._grantable(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._grantable(uuid, timestamptz)', 'execute'), '_grantable is service_role only');
select ok(not has_function_privilege('anon', 'public._grant_seat(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._grant_seat(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._grant_seat(uuid, timestamptz)', 'execute'), '_grant_seat is service_role only');
select is(array(select s from unnest(array['pending_payment', 'requested', 'confirmed', 'boarded', 'completed', 'no_show', 'not_boarded',
  'cancelled_by_passenger', 'cancelled_by_driver', 'declined', 'expired', 'payment_failed', 'refund_due']) s
  where public._subsidy_charged(s, now() + interval '1 minute', now())),
  array['pending_payment', 'requested', 'confirmed', 'boarded', 'completed', 'no_show', 'not_boarded'],
  'only live, completed, no_show and not_boarded bookings are charged a subsidy');

-- Task 5: subsidy at release
select ok(not has_function_privilege('anon', 'public._subsidy_share(text, bigint, bigint, bigint, text)', 'execute')
  and not has_function_privilege('authenticated', 'public._subsidy_share(text, bigint, bigint, bigint, text)', 'execute')
  and has_function_privilege('service_role', 'public._subsidy_share(text, bigint, bigint, bigint, text)', 'execute'), '_subsidy_share is service_role only');
select ok(not has_function_privilege('anon', 'public.subsidy_shares(uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'public.subsidy_shares(uuid[])', 'execute')
  and has_function_privilege('service_role', 'public.subsidy_shares(uuid[])', 'execute'), 'subsidy_shares is service_role only');
select ok(not has_function_privilege('anon', 'public.release_booking(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.release_booking(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.release_booking(uuid, timestamptz)', 'execute'), 'release_booking is service_role only');
select ok(not has_function_privilege('anon', 'public.due_releases(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.due_releases(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.due_releases(timestamptz)', 'execute'), 'due_releases is service_role only');
select ok(not has_function_privilege('anon', 'public.resolve_dispute(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.resolve_dispute(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.resolve_dispute(uuid, uuid, text, timestamptz)', 'execute'), 'resolve_dispute is service_role only');
select ok(not has_function_privilege('anon', 'public.cancel_booking_passenger(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.cancel_booking_passenger(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.cancel_booking_passenger(uuid, uuid, timestamptz)', 'execute'), 'cancel_booking_passenger is service_role only');
select ok(not has_function_privilege('anon', 'public.driver_earnings_totals(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.driver_earnings_totals(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.driver_earnings_totals(uuid)', 'execute'), 'driver_earnings_totals is service_role only');
select is(array[
    public._subsidy_share('completed', 65000, 32500, 32500, null),
    public._subsidy_share('no_show', 65000, 32500, 32500, null),
    public._subsidy_share('cancelled_by_passenger', 65000, 32500, 16250, 'half'),
    public._subsidy_share('cancelled_by_passenger', 65000, 32500, 0, 'full'),
    public._subsidy_share('cancelled_by_passenger', 65000, 65000, 0, 'full'),
    public._subsidy_share('cancelled_by_passenger', 65000, 65000, 0, 'half'),
    public._subsidy_share('cancelled_by_passenger', 65000, 65000, 0, 'none'),
    public._subsidy_share('cancelled_by_driver', 65000, 32500, 0, null),
    public._subsidy_share('completed', 65000, 0, 65000, null)],
  array[32500, 32500, 16250, 0, 0, 32500, 65000, 0, 0]::bigint[],
  '_subsidy_share: full share on completed/no_show, pro rata on a cancel, 0 booking follows the tier (full 0, half floor half, none all)');
select has_column('public', 'ledger_entries', 'company_payment_id', 'ledger_entries.company_payment_id exists');
select has_column('public', 'bookings', 'subsidy_released_kobo', 'bookings.subsidy_released_kobo exists');

-- Task 6: billing
insert into public.company_payments (id, company_id, reference, kind, amount_kobo, provider, status) values
  ('00000000-0000-0000-0000-0000000004e1', '00000000-0000-0000-0000-0000000004c1', 'cp_pgtap_acme', 'topup', 1000000, 'fake', 'initialized'),
  ('00000000-0000-0000-0000-0000000004e2', '00000000-0000-0000-0000-0000000004c2', 'cp_pgtap_beta', 'topup', 1000000, 'fake', 'initialized');
insert into public.company_invoices (company_id, month, fee_kobo, subsidy_kobo, total_kobo, paid_from_prepaid_kobo, amount_due_kobo,
    status, issued_at, due_at) values
  ('00000000-0000-0000-0000-0000000004c1', '2026-11', 100, 0, 100, 0, 100, 'open', now(), now() + interval '14 days'),
  ('00000000-0000-0000-0000-0000000004c2', '2026-11', 100, 0, 100, 0, 100, 'open', now(), now() + interval '14 days');
select lives_ok($$insert into public.ledger_entries (txn_id, account, company_payment_id, debit_kobo)
  values (gen_random_uuid(), 'paystack_cash', '00000000-0000-0000-0000-0000000004e1', 100)$$,
  'a paystack_cash row may carry company_payment_id instead of payment_id');
select throws_ok($$insert into public.ledger_entries (txn_id, account, company_payment_id, debit_kobo)
  values (gen_random_uuid(), 'paystack_cash', gen_random_uuid(), 100)$$, '23503', null,
  'ledger_entries.company_payment_id must name a company payment');
select fk_ok('public', 'ledger_entries', 'company_payment_id', 'public', 'company_payments', 'id');
select ok(not has_function_privilege('anon', 'public.start_company_payment(uuid, text, bigint, uuid, text, timestamptz, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.start_company_payment(uuid, text, bigint, uuid, text, timestamptz, text)', 'execute')
  and has_function_privilege('service_role', 'public.start_company_payment(uuid, text, bigint, uuid, text, timestamptz, text)', 'execute'),
  'start_company_payment is service_role only');
select ok(not has_function_privilege('anon', 'public.confirm_company_payment(text, bigint, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.confirm_company_payment(text, bigint, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.confirm_company_payment(text, bigint, timestamptz)', 'execute'),
  'confirm_company_payment is service_role only');
select ok(not has_function_privilege('anon', 'public.mark_company_payment_failed(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.mark_company_payment_failed(text)', 'execute')
  and has_function_privilege('service_role', 'public.mark_company_payment_failed(text)', 'execute'),
  'mark_company_payment_failed is service_role only');
select ok(not has_function_privilege('anon', 'public.issue_invoice(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.issue_invoice(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.issue_invoice(uuid, text, timestamptz)', 'execute'),
  'issue_invoice is service_role only');
select ok(not has_function_privilege('anon', 'public.admin_mark_invoice_paid(uuid, uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_mark_invoice_paid(uuid, uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.admin_mark_invoice_paid(uuid, uuid, text, timestamptz)', 'execute'),
  'admin_mark_invoice_paid is service_role only');
select ok(not has_function_privilege('anon', 'public.claim_low_balance_warnings(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_low_balance_warnings(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.claim_low_balance_warnings(timestamptz)', 'execute'),
  'claim_low_balance_warnings is service_role only');

select ok(not has_function_privilege('anon', 'public._admin_company(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._admin_company(uuid)', 'execute')
  and has_function_privilege('service_role', 'public._admin_company(uuid)', 'execute'), '_admin_company is service_role only');
select ok(not has_function_privilege('anon', 'public._company_balance(uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public._company_balance(uuid, text)', 'execute')
  and has_function_privilege('service_role', 'public._company_balance(uuid, text)', 'execute'), '_company_balance is service_role only');
select ok(not has_function_privilege('anon', 'public._post_company_payment(public.company_payments, bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public._post_company_payment(public.company_payments, bigint)', 'execute')
  and has_function_privilege('service_role', 'public._post_company_payment(public.company_payments, bigint)', 'execute'),
  '_post_company_payment is service_role only');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a2","role":"authenticated"}';
select is((select count(*)::int from public.company_payments) + (select count(*)::int from public.company_invoices), 0,
  'staff cannot read company payments or invoices');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select results_eq($$select company_id::text from public.company_payments union all select company_id::text from public.company_invoices$$,
  array['00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004c1'],
  'a company admin reads only their own company payments and invoices');
select throws_ok($$update public.company_invoices set status = 'paid'$$, '42501', null, 'company admins cannot write invoices');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a5","role":"authenticated"}';
select is((select count(*)::int from public.company_payments where company_id::text like '00000000-0000-0000-0000-0000000004c%')
  + (select count(*)::int from public.company_invoices where company_id::text like '00000000-0000-0000-0000-0000000004c%'), 4,
  'platform admins read all company payments and invoices');
reset role;
set local role anon;
select throws_ok($$select 1 from public.company_invoices$$, '42501', null, 'anon cannot read invoices');
reset role;

-- Final review fixes (20261230000009).
-- I-2: company RLS follows account and company status. a1 is the active admin of Acme (c1), which has members, an invite, a
-- payment and an invoice; a4 is active staff of Acme.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.companies) + (select count(*)::int from public.company_members)
  + (select count(*)::int from public.company_invites) + (select count(*)::int from public.company_payments)
  + (select count(*)::int from public.company_invoices) + (select count(*)::int from public.company_subsidy_rules), 1 + 3 + 1 + 1 + 1 + 1,
  'an active company admin reads their company, members, invites, payments, invoices and rule');
reset role;
update public.profiles set status = 'paused' where id = '00000000-0000-0000-0000-0000000004a1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.companies) + (select count(*)::int from public.company_members)
  + (select count(*)::int from public.company_invites) + (select count(*)::int from public.company_payments)
  + (select count(*)::int from public.company_invoices) + (select count(*)::int from public.company_subsidy_rules), 0,
  'a paused company admin reads no company, members, invites, payments, invoices or rule');
select is((select count(*)::int from public._my_company_ids()) + (select count(*)::int from public._my_admin_company_ids()), 0,
  'the RLS helpers return nothing for a paused account');
reset role;
update public.profiles set status = 'removed' where id = '00000000-0000-0000-0000-0000000004a1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.companies) + (select count(*)::int from public.company_members), 0,
  'a removed account reads no company rows');
reset role;
update public.profiles set status = 'active' where id = '00000000-0000-0000-0000-0000000004a1';
update public.companies set status = 'suspended' where id = '00000000-0000-0000-0000-0000000004c1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a1","role":"authenticated"}';
select is((select count(*)::int from public.companies) + (select count(*)::int from public.company_members)
  + (select count(*)::int from public.company_invites) + (select count(*)::int from public.company_payments)
  + (select count(*)::int from public.company_invoices) + (select count(*)::int from public.company_subsidy_rules), 0,
  'the admin of a suspended company reads no company, members, invites, payments, invoices or rule');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a4","role":"authenticated"}';
select is((select count(*)::int from public.companies) + (select count(*)::int from public.company_members)
  + (select count(*)::int from public.company_subsidy_rules), 0, 'staff of a suspended company read no company rows');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a3","role":"authenticated"}';
select results_eq($$select name from public.companies$$, array['Beta'], 'staff of another, active company still read it');
reset role;
update public.companies set status = 'active' where id = '00000000-0000-0000-0000-0000000004c1';

-- Minor 1: authenticated API reads of companies are limited to identity columns.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000004a4","role":"authenticated"}';
select results_eq($$select id::text || '/' || name || '/' || status from public.companies$$,
  array['00000000-0000-0000-0000-0000000004c1/Acme/active'], 'staff read their company''s id, name and status');
select throws_ok($$select monthly_fee_kobo from public.companies$$, '42501', null, 'staff cannot read the company fee');
select throws_ok($$select invite_code, billing_mode from public.companies$$, '42501', null, 'nor the invite code or billing mode');
reset role;

-- I-1: one shared rule for the cap and the prepaid reservation.
select ok(case when to_regprocedure('public._subsidy_committed(public.bookings, timestamptz)') is null then false else
  not has_function_privilege('anon', 'public._subsidy_committed(public.bookings, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public._subsidy_committed(public.bookings, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public._subsidy_committed(public.bookings, timestamptz)', 'execute') end,
  '_subsidy_committed is service_role only');
-- I-3: anonymise_user stays service_role only.
select ok(not has_function_privilege('anon', 'public.anonymise_user(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.anonymise_user(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.anonymise_user(uuid, timestamptz)', 'execute'), 'anonymise_user is service_role only');
-- Every function this migration (re)defines is security definer with an empty search_path.
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public._my_company_ids()'), to_regprocedure('public._my_admin_company_ids()'),
       to_regprocedure('public._subsidy_committed(public.bookings, timestamptz)'),
       to_regprocedure('public.company_subsidy_used_at(uuid, uuid, text, timestamptz)'),
       to_regprocedure('public.company_prepaid_available_at(uuid, timestamptz)'),
       to_regprocedure('public.company_rides_report(uuid, text, timestamptz)'),
       to_regprocedure('public.anonymise_user(uuid, timestamptz)'))),
  7, 'the final-review functions are security definer with search_path = ''''');
select ok(
  (select bool_and(not has_function_privilege('anon', o, 'execute') and has_function_privilege('authenticated', o, 'execute'))
   from unnest(array[to_regprocedure('public._my_company_ids()'), to_regprocedure('public._my_admin_company_ids()')]) o),
  'the RLS helpers keep their grants (authenticated, not anon)');

select * from finish();
rollback;
