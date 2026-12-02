-- Phase 3 task 7: live trip share links, emergency contacts and emergency alerts.

-- One unguessable token per booking; the public share page reads it through the service role only.
create table public.share_links (
  token text primary key check (char_length(token) = 43),
  booking_id uuid not null unique references public.bookings on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.share_links enable row level security;
revoke all on public.share_links from anon, authenticated;

create table public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null,
  created_at timestamptz not null default now()
);
create index emergency_contacts_user_idx on public.emergency_contacts (user_id);
alter table public.emergency_contacts enable row level security;
revoke insert, update, delete, truncate on public.emergency_contacts from anon, authenticated;
revoke all on public.emergency_contacts from anon;
create policy emergency_contacts_select on public.emergency_contacts for select to authenticated
  using (user_id = (select auth.uid()));

-- At most 3 contacts per user, also under concurrent inserts (serialised per user).
create function public.enforce_max_emergency_contacts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('emergency_contacts:' || new.user_id::text, 0));
  if (select count(*) from public.emergency_contacts where user_id = new.user_id) >= 3 then
    raise exception 'MAX_CONTACTS' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_max_emergency_contacts() from public, anon, authenticated;
grant execute on function public.enforce_max_emergency_contacts() to service_role;
create trigger emergency_contacts_max before insert on public.emergency_contacts
  for each row execute function public.enforce_max_emergency_contacts();

create table public.emergency_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  instance_id uuid references public.trip_instances on delete set null,
  booking_id uuid references public.bookings on delete set null,
  lat float8 check (lat is null or lat between -90 and 90),
  lng float8 check (lng is null or lng between -180 and 180),
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by uuid references public.profiles on delete set null,
  resolved_at timestamptz,
  note text
);
create index emergency_alerts_status_idx on public.emergency_alerts (status, created_at desc);
alter table public.emergency_alerts enable row level security;
revoke all on public.emergency_alerts from anon;
revoke insert, update, delete, truncate on public.emergency_alerts from authenticated;
create policy emergency_alerts_select on public.emergency_alerts for select to authenticated
  using (public.is_admin());

-- Anonymising a user also removes the phone numbers they saved for their emergency contacts.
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
  perform public.stop_user_trips(p_user, p_now);
end;
$$;
