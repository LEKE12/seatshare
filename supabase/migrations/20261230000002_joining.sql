-- Phase 4 task 2: joining a company (invite code, work-email code, invite link), removing and leaving.
-- Codes and tokens are stored as SHA-256 hashes only (hashed by the caller).

create table public.company_email_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  company_id uuid not null references public.companies on delete cascade,
  email text not null,
  code_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  wrong_tries int not null default 0,
  used_at timestamptz
);
create index company_email_codes_user on public.company_email_codes (user_id, created_at);
alter table public.company_email_codes enable row level security;
revoke all on public.company_email_codes from anon, authenticated; -- service only

create table public.company_invites (
  token_hash text primary key,
  company_id uuid not null references public.companies on delete cascade,
  email text not null,
  invited_by uuid not null references public.profiles on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by uuid references public.profiles on delete restrict,
  accepted_at timestamptz
);
create index company_invites_company on public.company_invites (company_id, created_at desc);
alter table public.company_invites enable row level security;
revoke all on public.company_invites from anon, authenticated;
grant select on public.company_invites to authenticated;
create policy company_invites_select on public.company_invites for select to authenticated
  using (company_id in (select public._my_admin_company_ids()));

-- Shared by every join path: locks the profile and checks it may join. Errors: NOT_VERIFIED, NOT_ACTIVE, IN_COMPANY.
create function public._assert_can_join(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_profile record;
begin
  select verification_status, status into v_profile from public.profiles where id = p_user for no key update;
  if not found or v_profile.verification_status <> 'verified' then raise exception 'NOT_VERIFIED'; end if;
  if v_profile.status <> 'active' then raise exception 'NOT_ACTIVE'; end if;
  if exists (select 1 from public.company_members where user_id = p_user and status = 'active') then
    raise exception 'IN_COMPANY';
  end if;
end $$;

-- Adds the user as staff after _assert_can_join. A previously removed row of the same company is reactivated.
create function public._join_company(p_user uuid, p_company uuid, p_via text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._assert_can_join(p_user);
  begin
    insert into public.company_members (company_id, user_id, role, joined_via, joined_at)
      values (p_company, p_user, 'staff', p_via, p_now)
      on conflict (company_id, user_id) do update
        set role = 'staff', status = 'active', joined_via = p_via, joined_at = p_now, removed_at = null;
  exception when unique_violation then
    raise exception 'IN_COMPANY';
  end;
end $$;

-- Errors: BAD_CODE, IN_COMPANY, NOT_VERIFIED, NOT_ACTIVE. Returns the company id.
create function public.join_with_code(p_user uuid, p_code text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  -- Verification and membership are reported first so the form can point the user at the right fix.
  perform public._assert_can_join(p_user);
  select id into v_company from public.companies
    where invite_code = upper(btrim(coalesce(p_code, ''))) and invite_code_enabled and status = 'active'
    for share;
  if v_company is null then raise exception 'BAD_CODE'; end if;
  perform public._join_company(p_user, v_company, 'code', p_now);
  return v_company;
end $$;

-- Errors: DOMAIN_NOT_FOUND, IN_COMPANY, NOT_VERIFIED, NOT_ACTIVE, TOO_MANY_CODES (more than 5 codes in the last hour or
-- 10 in the last 24 h, which also bounds the total wrong tries). Earlier unused codes of the user stop working.
create function public.start_email_join(p_user uuid, p_email text, p_code_hash text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_domain text;
  v_company uuid;
begin
  perform public._assert_can_join(p_user);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'DOMAIN_NOT_FOUND'; end if;
  v_domain := split_part(v_email, '@', 2);
  select id into v_company from public.companies
    where status = 'active' and v_domain = any (email_domains) order by created_at, id limit 1;
  if v_company is null then raise exception 'DOMAIN_NOT_FOUND'; end if;
  -- The profile row is locked by _assert_can_join, so concurrent requests by one user are serialised here.
  if (select count(*) from public.company_email_codes
        where user_id = p_user and created_at > p_now - interval '1 hour' and created_at <= p_now) >= 5
     or (select count(*) from public.company_email_codes
        where user_id = p_user and created_at > p_now - interval '24 hours' and created_at <= p_now) >= 10 then
    raise exception 'TOO_MANY_CODES';
  end if;
  update public.company_email_codes set used_at = p_now where user_id = p_user and used_at is null;
  insert into public.company_email_codes (user_id, company_id, email, code_hash, created_at, expires_at)
    values (p_user, v_company, v_email, p_code_hash, p_now, p_now + interval '15 minutes');
  return v_company;
end $$;

-- Checks the newest unused code of the user. A wrong code returns NULL after counting the try (raising would roll the
-- count back); callers treat NULL as WRONG_CODE. Errors: TOO_MANY, EXPIRED, IN_COMPANY, NOT_VERIFIED, NOT_ACTIVE.
-- A missing or used code is NULL too. After 5 wrong tries even the right code is refused.
create function public.finish_email_join(p_user uuid, p_code_hash text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  perform 1 from public.profiles where id = p_user for no key update;
  select * into v_row from public.company_email_codes
    where user_id = p_user and used_at is null order by expires_at desc, id limit 1 for update;
  if not found then return null; end if;
  if v_row.wrong_tries >= 5 then raise exception 'TOO_MANY'; end if;
  if v_row.expires_at <= p_now then raise exception 'EXPIRED'; end if;
  if v_row.code_hash is distinct from p_code_hash then
    update public.company_email_codes set wrong_tries = wrong_tries + 1 where id = v_row.id;
    return null;
  end if;
  perform 1 from public.companies where id = v_row.company_id and status = 'active' for share;
  if not found then raise exception 'EXPIRED'; end if;
  perform public._join_company(p_user, v_row.company_id, 'email', p_now);
  update public.company_email_codes set used_at = p_now where id = v_row.id;
  return v_row.company_id;
end $$;

-- The caller must be an active admin of an active company. Errors: NOT_COMPANY_ADMIN, BAD_EMAIL.
create function public.create_invite(p_admin uuid, p_email text, p_token_hash text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  select m.company_id into v_company
    from public.company_members m
    join public.companies c on c.id = m.company_id and c.status = 'active'
    join public.profiles p on p.id = m.user_id and p.status = 'active'
    where m.user_id = p_admin and m.status = 'active' and m.role = 'admin';
  if v_company is null then raise exception 'NOT_COMPANY_ADMIN'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'BAD_EMAIL'; end if;
  insert into public.company_invites (token_hash, company_id, email, invited_by, created_at, expires_at)
    values (p_token_hash, v_company, v_email, p_admin, p_now, p_now + interval '14 days');
end $$;

-- Errors: INVITE_INVALID (unknown, expired, used, or company suspended), IN_COMPANY, NOT_VERIFIED, NOT_ACTIVE.
-- A failed accept raises, so the invite stays usable.
create function public.accept_invite(p_user uuid, p_token_hash text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_inv record;
begin
  select i.company_id, i.expires_at, i.accepted_at into v_inv
    from public.company_invites i join public.companies c on c.id = i.company_id and c.status = 'active'
    where i.token_hash = p_token_hash for update of i;
  if not found or v_inv.accepted_at is not null or v_inv.expires_at <= p_now then raise exception 'INVITE_INVALID'; end if;
  perform public._join_company(p_user, v_inv.company_id, 'invite', p_now);
  update public.company_invites set accepted_by = p_user, accepted_at = p_now where token_hash = p_token_hash;
  return v_inv.company_id;
end $$;

-- Company admin removes staff of their own company. Errors: NOT_COMPANY_ADMIN, SELF, NOT_MEMBER, TARGET_ADMIN.
create function public.remove_member(p_admin uuid, p_user uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_target record;
begin
  select m.company_id into v_company
    from public.company_members m
    join public.companies c on c.id = m.company_id and c.status = 'active'
    join public.profiles p on p.id = m.user_id and p.status = 'active'
    where m.user_id = p_admin and m.status = 'active' and m.role = 'admin';
  if v_company is null then raise exception 'NOT_COMPANY_ADMIN'; end if;
  if p_admin = p_user then raise exception 'SELF'; end if;
  select role into v_target from public.company_members
    where company_id = v_company and user_id = p_user and status = 'active' for update;
  if not found then raise exception 'NOT_MEMBER'; end if;
  if v_target.role = 'admin' then raise exception 'TARGET_ADMIN'; end if;
  update public.company_members set status = 'removed', removed_at = p_now
    where company_id = v_company and user_id = p_user;
end $$;

-- Staff only (company admins are managed by the platform team). Errors: NOT_MEMBER, IS_ADMIN.
create function public.leave_company(p_user uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
begin
  select role into v_role from public.company_members where user_id = p_user and status = 'active' for update;
  if not found then raise exception 'NOT_MEMBER'; end if;
  if v_role = 'admin' then raise exception 'IS_ADMIN'; end if;
  update public.company_members set status = 'removed', removed_at = p_now where user_id = p_user and status = 'active';
end $$;

-- Redefinitions (latest bodies from 20261220000015_final_fixes.sql) that also end the user's company memberships.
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
  update public.company_members set status = 'removed', removed_at = p_now where user_id = p_user and status = 'active';
  perform public.stop_user_trips(p_user, p_now);
end;
$$;

create or replace function public.set_user_status(p_admin uuid, p_user uuid, p_action text, p_note text, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_target record;
  v_stopped int := 0;
  v_cancelled jsonb := '[]'::jsonb;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_action is null or p_action not in ('warn', 'pause', 'remove', 'reactivate') then raise exception 'BAD_ACTION'; end if;
  if p_admin = p_user then raise exception 'SELF'; end if;
  select id, is_admin into v_target from public.profiles where id = p_user for no key update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_target.is_admin then raise exception 'TARGET_ADMIN'; end if;
  if p_action = 'pause' then
    update public.profiles set status = 'paused' where id = p_user;
    v_cancelled := public._cancel_paused_driver_instances(p_user, p_now);
    v_stopped := jsonb_array_length(v_cancelled);
  elsif p_action = 'reactivate' then
    update public.profiles set status = 'active' where id = p_user;
  elsif p_action = 'remove' then
    update public.profiles set status = 'removed', is_admin = false where id = p_user;
    update public.company_members set status = 'removed', removed_at = p_now where user_id = p_user and status = 'active';
    v_stopped := public.stop_user_trips(p_user, p_now);
  end if;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'user_' || p_action, p_user, jsonb_build_object('note', left(coalesce(p_note, ''), 500), 'trips_stopped', v_stopped), p_now);
  return jsonb_build_object('action', p_action, 'trips_stopped', v_stopped, 'cancelled', v_cancelled);
end;
$$;

revoke all on function public._assert_can_join(uuid) from public, anon, authenticated;
revoke all on function public._join_company(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.join_with_code(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.start_email_join(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.finish_email_join(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.create_invite(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.accept_invite(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.remove_member(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.leave_company(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._assert_can_join(uuid) to service_role;
grant execute on function public._join_company(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.join_with_code(uuid, text, timestamptz) to service_role;
grant execute on function public.start_email_join(uuid, text, text, timestamptz) to service_role;
grant execute on function public.finish_email_join(uuid, text, timestamptz) to service_role;
grant execute on function public.create_invite(uuid, text, text, timestamptz) to service_role;
grant execute on function public.accept_invite(uuid, text, timestamptz) to service_role;
grant execute on function public.remove_member(uuid, uuid, timestamptz) to service_role;
grant execute on function public.leave_company(uuid, timestamptz) to service_role;
