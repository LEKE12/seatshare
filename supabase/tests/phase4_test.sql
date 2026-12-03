begin;
select plan(18);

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
set local role anon;
set local request.jwt.claims = '';
select throws_ok($$select * from public.companies$$, '42501', null, 'anon cannot read companies');

select * from finish();
rollback;
