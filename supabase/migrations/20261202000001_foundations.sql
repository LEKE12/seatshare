-- SeatShare Phase 1 foundations: identity, driver applications, admin review.

create type public.verification_status as enum ('unverified', 'verified', 'failed');
create type public.account_status as enum ('active', 'paused', 'removed');
create type public.gender as enum ('male', 'female');
create type public.application_status as enum ('draft', 'submitted', 'approved', 'rejected');
create type public.attempt_kind as enum ('nin_selfie', 'drivers_licence', 'bank_account');
create type public.attempt_result as enum ('passed', 'failed', 'error');
create type public.document_kind as enum
  ('vehicle_front', 'vehicle_back', 'vehicle_interior', 'vehicle_papers', 'insurance');

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  phone text not null unique,
  first_name text,
  last_name text,
  date_of_birth date,
  gender public.gender,
  photo_path text,
  verification_status public.verification_status not null default 'unverified',
  nin_hash text unique,
  nin_last4 text,
  consent_at timestamptz,
  consent_version text,
  is_admin boolean not null default false,
  status public.account_status not null default 'active',
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

-- Create a profile for every new phone user. GoTrue stores auth.users.phone
-- without the leading '+', so we add it to get E.164. Users without a phone
-- (e.g. admin-created email-only users) get no profile because profiles.phone
-- is NOT NULL; all real users sign in by phone.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.phone is null or new.phone = '' then
    return new;
  end if;
  insert into public.profiles (id, phone) values (new.id, '+' || new.phone);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.verification_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles,
  kind public.attempt_kind not null,
  provider text not null,
  result public.attempt_result not null,
  reason text,
  created_at timestamptz not null default now()
);
create index verification_attempts_user_created_idx
  on public.verification_attempts (user_id, created_at desc);

create table public.driver_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles,
  status public.application_status not null default 'draft',
  licence_number text,
  licence_expiry date,
  licence_verified_at timestamptz,
  plate text unique,
  make text,
  model text,
  colour text,
  year int,
  seats int check (seats between 4 and 8),
  bank_code text,
  bank_account_number text,
  bank_account_name text,
  bank_verified_at timestamptz,
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.driver_documents (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.driver_applications on delete cascade,
  kind public.document_kind not null,
  storage_path text not null,
  created_at timestamptz not null default now(),
  unique (application_id, kind)
);

create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles,
  action text not null,
  target_id uuid not null,
  details jsonb,
  created_at timestamptz not null default now()
);

-- Security definer so it can read profiles without going through profiles RLS
-- (which itself calls is_admin()), avoiding recursion. search_path is pinned.
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.is_admin from public.profiles p where p.id = auth.uid()),
    false
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- Row level security. Writes are done by server actions with the service role,
-- so no insert/update/delete policies exist for clients.
alter table public.profiles enable row level security;
alter table public.verification_attempts enable row level security;
alter table public.driver_applications enable row level security;
alter table public.driver_documents enable row level security;
alter table public.admin_audit_log enable row level security;

create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

create policy verification_attempts_select on public.verification_attempts
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy driver_applications_select on public.driver_applications
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy driver_documents_select on public.driver_documents
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.driver_applications a
      where a.id = driver_documents.application_id and a.user_id = auth.uid()
    )
  );

create policy admin_audit_log_select on public.admin_audit_log
  for select to authenticated
  using (public.is_admin());

-- Anonymous visitors get no direct table access at all.
revoke all on
  public.profiles, public.verification_attempts, public.driver_applications,
  public.driver_documents, public.admin_audit_log
  from anon;

-- Storage: private buckets, object path convention <user_id>/<name>.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', false), ('driver-docs', 'driver-docs', false)
on conflict (id) do nothing;

create policy driver_docs_owner_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'driver-docs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy driver_docs_owner_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'driver-docs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy driver_docs_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'driver-docs' and public.is_admin());

create policy avatars_owner_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy avatars_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and public.is_admin());
