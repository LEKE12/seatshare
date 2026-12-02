begin;
select plan(9);

-- Fixed ids: A and B are ordinary users, C is an admin.
-- GoTrue stores phones without '+'.
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-00000000000a', '2348000000901', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000000b', '2348000000902', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000000c', '2348000000903', 'authenticated', 'authenticated');

update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-00000000000c';

insert into public.driver_applications (user_id, plate) values
  ('00000000-0000-0000-0000-00000000000a', 'AAA111AA'),
  ('00000000-0000-0000-0000-00000000000b', 'BBB222BB');

insert into public.admin_audit_log (admin_id, action, target_id) values
  ('00000000-0000-0000-0000-00000000000c', 'approve', '00000000-0000-0000-0000-00000000000b');

insert into storage.objects (bucket_id, name) values
  ('driver-docs', '00000000-0000-0000-0000-00000000000b/licence.jpg');

-- 1. profile auto-created with E.164 phone
select is(
  (select phone from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  '+2348000000901',
  'profile auto-created with E.164 phone'
);

-- Act as user A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';

-- 2. A sees own profile only
select results_eq($$select count(*)::int from public.profiles$$, array[1], 'A sees only own profile');

-- 3. A cannot update own verification_status
select results_eq(
  $$with u as (update public.profiles set verification_status = 'verified'
              where id = auth.uid() returning 1)
   select count(*)::int from u$$,
  array[0],
  'A cannot update own verification_status'
);

-- 4. A cannot see B's driver application
select is(
  (select count(*)::int from public.driver_applications
   where user_id = '00000000-0000-0000-0000-00000000000b'),
  0,
  'A cannot see B application'
);

-- 6. A cannot read admin_audit_log
select is((select count(*)::int from public.admin_audit_log), 0, 'A cannot read admin_audit_log');

-- 8. A cannot read an object under B's folder in driver-docs
select is(
  (select count(*)::int from storage.objects
   where bucket_id = 'driver-docs'
     and name = '00000000-0000-0000-0000-00000000000b/licence.jpg'),
  0,
  'A cannot read B driver-docs object'
);

reset role;

-- Act as admin C
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}';

-- 5. admin sees both applications
select is((select count(*)::int from public.driver_applications where user_id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b')), 2, 'admin sees both applications');

-- 9. admin can read B's driver-docs object
select is(
  (select count(*)::int from storage.objects
   where bucket_id = 'driver-docs'
     and name = '00000000-0000-0000-0000-00000000000b/licence.jpg'),
  1,
  'admin can read driver-docs objects'
);

reset role;

-- 7. nin_hash is unique (as postgres)
select throws_ok(
  $$update public.profiles set nin_hash = 'x'
    where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b')$$,
  '23505'
);

select * from finish();
rollback;
