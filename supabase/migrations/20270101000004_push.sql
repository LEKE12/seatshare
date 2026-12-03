-- Phase 5 task 5: Web Push. One row per browser that turned on trip alerts. The endpoint is unique: a browser that
-- subscribes again (or is now signed in as someone else) updates its row. Writes go through POST /api/push/subscribe with
-- the service role; the live notifier deletes a row when the push service answers 404/410.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 2048),
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke insert, update, delete, truncate on public.push_subscriptions from anon, authenticated;
create policy push_subscriptions_select on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------- anonymise_user ----------
-- Redefined from 20261230000009_phase4_review_fixes.sql (the latest body). Also deletes the user's push subscriptions,
-- so a removed account's phones stop getting alerts.
create or replace function public.anonymise_user(p_user uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set
    first_name = 'Removed', last_name = 'User', photo_path = null, status = 'removed', is_admin = false,
    nin_hash = null, nin_last4 = null, date_of_birth = null,
    phone = 'removed-' || p_user::text -- frees the phone for a new account
  where id = p_user;
  if not found then
    raise exception 'no such user %', p_user;
  end if;
  update public.driver_applications set plate = 'REMOVED-' || left(p_user::text, 8), licence_number = null
    where user_id = p_user;
  delete from public.driver_documents
    where application_id in (select id from public.driver_applications where user_id = p_user);
  delete from public.verification_attempts where user_id = p_user;
  delete from public.emergency_contacts where user_id = p_user;
  delete from public.notifications where user_id = p_user;
  delete from public.push_subscriptions where user_id = p_user;
  delete from public.company_email_codes where user_id = p_user;
  update public.company_invites set email = 'removed' where accepted_by = p_user;
  update public.company_members set status = 'removed', removed_at = p_now where user_id = p_user and status = 'active';
  perform public.stop_user_trips(p_user, p_now);
end;
$$;
revoke all on function public.anonymise_user(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.anonymise_user(uuid, timestamptz) to service_role;
