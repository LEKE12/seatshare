-- Phase 4 task 1: companies, membership, subsidy rules, platform-admin setup functions, email outbox.

alter table public.fake_outbox drop constraint fake_outbox_channel_check;
alter table public.fake_outbox add constraint fake_outbox_channel_check check (channel in ('push', 'sms', 'email'));
alter table public.fake_outbox add column to_email text;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  email_domains text[] not null default '{}',
  invite_code text unique,
  invite_code_enabled boolean not null default true,
  billing_mode text not null check (billing_mode in ('invoice', 'prepaid')),
  monthly_fee_kobo bigint not null check (monthly_fee_kobo >= 0),
  status text not null default 'active' check (status in ('active', 'suspended')),
  low_balance_warned_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.company_members (
  company_id uuid not null references public.companies on delete restrict,
  user_id uuid not null references public.profiles on delete restrict,
  role text not null check (role in ('staff', 'admin')),
  status text not null default 'active' check (status in ('active', 'removed')),
  joined_via text not null check (joined_via in ('admin', 'email', 'code', 'invite')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (company_id, user_id)
);
create unique index company_members_one_active on public.company_members (user_id) where status = 'active';

create table public.company_subsidy_rules (
  company_id uuid primary key references public.companies on delete restrict,
  kind text not null default 'none' check (kind in ('none', 'fixed', 'percent', 'full')),
  amount_kobo bigint check (amount_kobo is null or amount_kobo >= 0),
  percent int check (percent is null or percent between 1 and 100),
  monthly_cap_kobo bigint check (monthly_cap_kobo is null or monthly_cap_kobo >= 0),
  allowed_days int[],
  allowed_place_ids text[],
  updated_at timestamptz not null default now()
);

-- RLS helpers (security definer so policies on company_members do not recurse).
create function public._my_company_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.company_members where user_id = auth.uid() and status = 'active';
$$;
create function public._my_admin_company_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.company_members where user_id = auth.uid() and status = 'active' and role = 'admin';
$$;
revoke all on function public._my_company_ids() from public, anon;
revoke all on function public._my_admin_company_ids() from public, anon;
grant execute on function public._my_company_ids() to authenticated, service_role;
grant execute on function public._my_admin_company_ids() to authenticated, service_role;

alter table public.companies enable row level security;
alter table public.company_members enable row level security;
alter table public.company_subsidy_rules enable row level security;
revoke all on public.companies, public.company_members, public.company_subsidy_rules from anon, authenticated;
grant select on public.companies, public.company_members, public.company_subsidy_rules to authenticated;

create policy companies_select on public.companies for select to authenticated
  using (id in (select public._my_company_ids()) or public.is_admin());
create policy company_rules_select on public.company_subsidy_rules for select to authenticated
  using (company_id in (select public._my_company_ids()) or public.is_admin());
create policy company_members_select on public.company_members for select to authenticated
  using (user_id = (select auth.uid())
    or company_id in (select public._my_admin_company_ids())
    or public.is_admin());

-- Invite code: 8 chars from an unambiguous alphabet, unique.
create function public._new_invite_code() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_bytes bytea;
begin
  loop
    v_code := '';
    v_bytes := extensions.gen_random_bytes(8);
    -- 32 divides 256, so byte % 32 is unbiased.
    for i in 0..7 loop
      v_code := v_code || substr(v_alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
    end loop;
    exit when not exists (select 1 from public.companies where invite_code = v_code);
  end loop;
  return v_code;
end $$;
revoke all on function public._new_invite_code() from public, anon, authenticated;
grant execute on function public._new_invite_code() to service_role;

create function public.admin_create_company(
  p_admin uuid, p_name text, p_domains text[], p_billing_mode text, p_fee bigint, p_now timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_domains text[];
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'BAD_NAME'; end if;
  if p_billing_mode is null or p_billing_mode not in ('invoice', 'prepaid') then raise exception 'BAD_BILLING_MODE'; end if;
  if p_fee is null or p_fee < 0 then raise exception 'BAD_FEE'; end if;
  select coalesce(array_agg(distinct d), '{}') into v_domains from (
    select lower(btrim(regexp_replace(x, '^\s*@', ''))) as d from unnest(coalesce(p_domains, '{}')) as x
  ) s where d <> '';
  if exists (select 1 from unnest(v_domains) d where d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') then
    raise exception 'BAD_DOMAIN';
  end if;
  insert into public.companies (name, email_domains, invite_code, billing_mode, monthly_fee_kobo, created_at)
    values (btrim(p_name), v_domains, public._new_invite_code(), p_billing_mode, p_fee, p_now)
    returning id into v_id;
  insert into public.company_subsidy_rules (company_id, kind, updated_at) values (v_id, 'none', p_now);
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'company_create', v_id,
      jsonb_build_object('name', btrim(p_name), 'domains', v_domains, 'billing_mode', p_billing_mode, 'fee_kobo', p_fee), p_now);
  return v_id;
end $$;

create function public.admin_set_company_admin(p_admin uuid, p_company uuid, p_user uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_m record;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  perform 1 from public.companies where id = p_company for update;
  if not found then raise exception 'NO_COMPANY'; end if;
  if not exists (select 1 from public.profiles where id = p_user and status = 'active') then raise exception 'NO_USER'; end if;
  if exists (select 1 from public.company_members where user_id = p_user and status = 'active' and company_id <> p_company) then
    raise exception 'IN_OTHER_COMPANY';
  end if;
  select * into v_m from public.company_members where company_id = p_company and user_id = p_user for update;
  if not found then
    begin
      insert into public.company_members (company_id, user_id, role, joined_via, joined_at)
        values (p_company, p_user, 'admin', 'admin', p_now);
    exception when unique_violation then
      raise exception 'IN_OTHER_COMPANY';
    end;
  else
    begin
      update public.company_members set role = 'admin', status = 'active', removed_at = null,
        joined_at = case when v_m.status = 'removed' then p_now else v_m.joined_at end
        where company_id = p_company and user_id = p_user;
    exception when unique_violation then
      raise exception 'IN_OTHER_COMPANY';
    end;
  end if;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'company_set_admin', p_company, jsonb_build_object('user_id', p_user), p_now);
end $$;

create function public.admin_set_subsidy_rule(p_admin uuid, p_company uuid, p_rule jsonb, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := p_rule ->> 'kind';
  v_amount bigint := nullif(p_rule ->> 'amount_kobo', '')::bigint;
  v_percent int := nullif(p_rule ->> 'percent', '')::int;
  v_cap bigint := nullif(p_rule ->> 'monthly_cap_kobo', '')::bigint;
  v_days int[];
  v_places text[];
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  perform 1 from public.companies where id = p_company for update;
  if not found then raise exception 'NO_COMPANY'; end if;
  if v_kind is null or v_kind not in ('none', 'fixed', 'percent', 'full') then raise exception 'BAD_KIND'; end if;
  if v_kind = 'fixed' and (v_amount is null or v_amount <= 0) then raise exception 'BAD_AMOUNT'; end if;
  if v_kind = 'percent' and (v_percent is null or v_percent not between 1 and 100) then raise exception 'BAD_PERCENT'; end if;
  if v_cap is not null and v_cap < 0 then raise exception 'BAD_CAP'; end if;
  if jsonb_typeof(p_rule -> 'allowed_days') = 'array' then
    select array_agg(x::int order by x::int) into v_days from jsonb_array_elements_text(p_rule -> 'allowed_days') x;
    if exists (select 1 from unnest(v_days) d where d not between 1 and 7) then raise exception 'BAD_DAYS'; end if;
    if coalesce(array_length(v_days, 1), 0) = 0 then v_days := null; end if;
  end if;
  if jsonb_typeof(p_rule -> 'allowed_place_ids') = 'array' then
    select array_agg(x) into v_places from jsonb_array_elements_text(p_rule -> 'allowed_place_ids') x;
  end if;
  update public.company_subsidy_rules set
    kind = v_kind,
    amount_kobo = case when v_kind = 'fixed' then v_amount end,
    percent = case when v_kind = 'percent' then v_percent end,
    monthly_cap_kobo = case when v_kind = 'none' then null else v_cap end,
    allowed_days = case when v_kind = 'none' then null else v_days end,
    allowed_place_ids = case when v_kind = 'none' then null else v_places end,
    updated_at = p_now
  where company_id = p_company;
  if not found then
    raise exception 'NO_COMPANY';
  end if;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'company_set_subsidy', p_company, p_rule, p_now);
end $$;

revoke all on function public.admin_create_company(uuid, text, text[], text, bigint, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_set_company_admin(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_set_subsidy_rule(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_create_company(uuid, text, text[], text, bigint, timestamptz) to service_role;
grant execute on function public.admin_set_company_admin(uuid, uuid, uuid, timestamptz) to service_role;
grant execute on function public.admin_set_subsidy_rule(uuid, uuid, jsonb, timestamptz) to service_role;
