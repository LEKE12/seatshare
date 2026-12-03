begin;
select plan(37);

-- ---------- privileges ----------
select ok(not has_function_privilege('anon', 'public.can_send_emergency_sms(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.can_send_emergency_sms(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.can_send_emergency_sms(uuid, timestamptz)', 'execute'),
  'can_send_emergency_sms is service_role only');
select ok(not has_function_privilege('anon', 'public.claim_stale_refunds(timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_stale_refunds(timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.claim_stale_refunds(timestamptz, int)', 'execute'),
  'claim_stale_refunds is service_role only');
select ok(not has_function_privilege('anon', 'public.claim_stale_payouts(timestamptz, int)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_stale_payouts(timestamptz, int)', 'execute')
  and has_function_privilege('service_role', 'public.claim_stale_payouts(timestamptz, int)', 'execute'),
  'claim_stale_payouts is service_role only');
select ok(not has_function_privilege('anon', 'public.release_refund_attempt(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.release_refund_attempt(text)', 'execute')
  and has_function_privilege('service_role', 'public.release_refund_attempt(text)', 'execute'),
  'release_refund_attempt is service_role only');
select ok(not has_function_privilege('anon', 'public.release_payout_attempt(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.release_payout_attempt(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.release_payout_attempt(uuid)', 'execute'),
  'release_payout_attempt is service_role only');
select ok(not has_function_privilege('anon', 'public.fail_refund_attempt(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.fail_refund_attempt(text)', 'execute')
  and has_function_privilege('service_role', 'public.fail_refund_attempt(text)', 'execute'),
  'fail_refund_attempt is service_role only');
select ok(not has_function_privilege('anon', 'public.fail_payout_attempt(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.fail_payout_attempt(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.fail_payout_attempt(uuid, timestamptz)', 'execute'),
  'fail_payout_attempt is service_role only');
select ok(not has_function_privilege('anon', 'public.record_refund(text, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_refund(text, boolean, text)', 'execute')
  and has_function_privilege('service_role', 'public.record_refund(text, boolean, text)', 'execute')
  and not has_function_privilege('anon', 'public.start_refund(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.start_refund(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.start_refund(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.due_refunds(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.due_refunds(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.due_refunds(timestamptz)', 'execute'),
  'the redefined refund functions stay service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public.can_send_emergency_sms(uuid, timestamptz)'),
       to_regprocedure('public.claim_stale_refunds(timestamptz, int)'),
       to_regprocedure('public.claim_stale_payouts(timestamptz, int)'),
       to_regprocedure('public.release_refund_attempt(text)'),
       to_regprocedure('public.release_payout_attempt(uuid)'),
       to_regprocedure('public.fail_refund_attempt(text)'),
       to_regprocedure('public.fail_payout_attempt(uuid, timestamptz)'),
       to_regprocedure('public.record_refund(text, boolean, text)'),
       to_regprocedure('public.start_refund(uuid, text, timestamptz)'),
       to_regprocedure('public.due_refunds(timestamptz)'))),
  10, 'the phase 5 task 1 functions are security definer with search_path = ''''');
select ok(not has_table_privilege('authenticated', 'public.emergency_sms_log', 'select')
  and not has_table_privilege('anon', 'public.emergency_sms_log', 'select')
  and not has_table_privilege('authenticated', 'public.emergency_sms_log', 'insert'),
  'emergency_sms_log is service only');

-- ---------- emergency SMS limit ----------
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000005a1', '2348000005001', 'authenticated', 'authenticated');
select ok(public.can_send_emergency_sms('00000000-0000-0000-0000-0000000005a1', '2027-03-01 09:00+00'),
  'a user with no SMS batches may send');
insert into public.emergency_sms_log (user_id, sent_at) values
  ('00000000-0000-0000-0000-0000000005a1', '2027-03-01 08:01+00'),
  ('00000000-0000-0000-0000-0000000005a1', '2027-03-01 08:30+00');
select ok(public.can_send_emergency_sms('00000000-0000-0000-0000-0000000005a1', '2027-03-01 09:00+00'),
  'two batches in the last hour still allow a third');
insert into public.emergency_sms_log (user_id, sent_at) values ('00000000-0000-0000-0000-0000000005a1', '2027-03-01 08:50+00');
select ok(not public.can_send_emergency_sms('00000000-0000-0000-0000-0000000005a1', '2027-03-01 09:00+00'),
  'three batches in the last hour block a fourth');
select ok(public.can_send_emergency_sms('00000000-0000-0000-0000-0000000005a1', '2027-03-01 09:01:30+00'),
  'a batch older than 60 minutes no longer counts');

-- ---------- retry cap ----------
select lives_ok($$ insert into public.payments (id, reference, passenger_id, amount_kobo, provider, status) values
  ('00000000-0000-0000-0000-0000000005b1', 'rs_pgtap_1', '00000000-0000-0000-0000-0000000005a1', 1000, 'fake', 'success');
  insert into public.refunds (payment_id, amount_kobo, refund_ref, status, attempts, created_at) values
  ('00000000-0000-0000-0000-0000000005b1', 1000, 'rf_pgtap_capped', 'pending', 5, '2027-03-01 08:00+00'),
  ('00000000-0000-0000-0000-0000000005b1', 1000, 'rf_pgtap_final', 'failed_final', 5, '2027-03-01 07:00+00') $$,
  'refunds accept failed_final');
select is((select count(*)::int from public.claim_stale_refunds('2027-03-01 09:00+00', 10) c where c.refund_ref = 'rf_pgtap_capped'),
  0, 'a pending refund that used 5 attempts is not re-driven');
select is((select status from public.refunds where refund_ref = 'rf_pgtap_capped'), 'failed_final',
  'and the claim marks it failed_final');

select ok(not has_function_privilege('anon', 'public.admin_update_settings(uuid, text, jsonb, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_update_settings(uuid, text, jsonb, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.admin_update_settings(uuid, text, jsonb, timestamptz)', 'execute'),
  'admin_update_settings is service_role only');

-- ---------- task 4: Paystack recipient cache ----------
select ok(not has_function_privilege('anon', 'public.set_paystack_recipient(text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.set_paystack_recipient(text, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.set_paystack_recipient(text, text, text)', 'execute'),
  'set_paystack_recipient is service_role only');
select ok(not has_function_privilege('anon', 'public.clear_paystack_recipient()', 'execute')
  and not has_function_privilege('authenticated', 'public.clear_paystack_recipient()', 'execute')
  and has_function_privilege('service_role', 'public.clear_paystack_recipient()', 'execute'),
  'clear_paystack_recipient is service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public.set_paystack_recipient(text, text, text)'),
       to_regprocedure('public.clear_paystack_recipient()'))),
  2, 'the task 4 functions are security definer with search_path = ''''');

select ok(not has_function_privilege('anon', 'public.reverse_payout(uuid, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.reverse_payout(uuid, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.reverse_payout(uuid, text, timestamptz)', 'execute'),
  'reverse_payout is service_role only');
select ok(not has_function_privilege('anon', 'public.reverse_refund(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.reverse_refund(text, text)', 'execute')
  and has_function_privilege('service_role', 'public.reverse_refund(text, text)', 'execute'),
  'reverse_refund is service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public.reverse_payout(uuid, text, timestamptz)'),
       to_regprocedure('public.reverse_refund(text, text)'))),
  2, 'the reversal functions are security definer with search_path = ''''');

select ok(not has_function_privilege('anon', 'public.payout_bounce_count(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.payout_bounce_count(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.payout_bounce_count(uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.payout_bounce_blocked(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.payout_bounce_blocked(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.payout_bounce_blocked(uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.clear_payout_bounce(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.clear_payout_bounce(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.clear_payout_bounce(uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.bounced_payout_drivers(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.bounced_payout_drivers(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.bounced_payout_drivers(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.due_payouts(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.due_payouts(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.due_payouts(timestamptz)', 'execute'),
  'the payout bounce functions and due_payouts(timestamptz) are service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public.payout_bounce_count(uuid, timestamptz)'),
       to_regprocedure('public.payout_bounce_blocked(uuid, timestamptz)'),
       to_regprocedure('public.clear_payout_bounce(uuid, timestamptz)'),
       to_regprocedure('public.bounced_payout_drivers(timestamptz)'),
       to_regprocedure('public.due_payouts(timestamptz)'))),
  5, 'the payout bounce functions are security definer with search_path = ''''');

-- ---------- task 5: push subscriptions ----------
select ok(not has_table_privilege('authenticated', 'public.push_subscriptions', 'insert')
  and not has_table_privilege('authenticated', 'public.push_subscriptions', 'update')
  and not has_table_privilege('authenticated', 'public.push_subscriptions', 'delete')
  and not has_table_privilege('anon', 'public.push_subscriptions', 'insert')
  and (select relrowsecurity from pg_class where oid = 'public.push_subscriptions'::regclass),
  'push_subscriptions: RLS on, no client writes');
select ok(not has_function_privilege('anon', 'public.anonymise_user(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.anonymise_user(uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.anonymise_user(uuid, timestamptz)', 'execute'),
  'anonymise_user (redefined for push) is service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid = to_regprocedure('public.anonymise_user(uuid, timestamptz)')),
  1, 'anonymise_user is security definer with search_path = ''''');
insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000005c1', '2348000005101', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000005c2', '2348000005102', 'authenticated', 'authenticated');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  ('00000000-0000-0000-0000-0000000005c1', 'https://fcm.googleapis.com/fcm/send/pgtap-1', 'k', 'a'),
  ('00000000-0000-0000-0000-0000000005c2', 'https://fcm.googleapis.com/fcm/send/pgtap-2', 'k', 'a');
select throws_ok($$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  ('00000000-0000-0000-0000-0000000005c2', 'https://fcm.googleapis.com/fcm/send/pgtap-1', 'k', 'a') $$,
  '23505', null, 'an endpoint is stored once');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000005c1","role":"authenticated"}';
select is((select array_agg(endpoint) from public.push_subscriptions),
  array['https://fcm.googleapis.com/fcm/send/pgtap-1'], 'a user sees only their own push subscriptions');
reset role;
select lives_ok($$ select public.anonymise_user('00000000-0000-0000-0000-0000000005c1', '2027-03-01 09:00+00') $$,
  'anonymise_user runs for a user with a push subscription');
select is((select count(*)::int from public.push_subscriptions where user_id = '00000000-0000-0000-0000-0000000005c1'),
  0, 'anonymising a user deletes their push subscriptions');

-- ---------- final review fixes (20270101000005) ----------
select ok(not has_function_privilege('anon', 'public.refund_claimable(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.refund_claimable(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.refund_claimable(uuid)', 'execute'),
  'refund_claimable is service_role only');
select ok(not has_function_privilege('anon', 'public.retry_failed_final_refund(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.retry_failed_final_refund(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.retry_failed_final_refund(uuid)', 'execute'),
  'retry_failed_final_refund is service_role only');
select ok(not has_function_privilege('anon', 'public.retry_failed_final_payout(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.retry_failed_final_payout(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.retry_failed_final_payout(uuid)', 'execute'),
  'retry_failed_final_payout is service_role only');
select is(
  (select count(*)::int from pg_proc p
   where p.prosecdef and p.proconfig @> array['search_path=""']
     and p.oid in (
       to_regprocedure('public.claim_stale_refunds(timestamptz, int)'),
       to_regprocedure('public.fail_refund_attempt(text)'),
       to_regprocedure('public.refund_claimable(uuid)'),
       to_regprocedure('public.due_refunds(timestamptz)'),
       to_regprocedure('public.start_refund(uuid, text, timestamptz)'),
       to_regprocedure('public.retry_failed_final_refund(uuid)'),
       to_regprocedure('public.claim_stale_payouts(timestamptz, int)'),
       to_regprocedure('public.fail_payout_attempt(uuid, timestamptz)'),
       to_regprocedure('public.retry_failed_final_payout(uuid)'))),
  9, 'the review-fix functions are security definer with search_path = ''''');

select * from finish();
rollback;
