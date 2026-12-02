-- In-app chat between a passenger and a driver about a trip. Clients may only read (participants); all writes go through server code.
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  passenger_id uuid not null references public.profiles on delete cascade,
  driver_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  unique (trip_id, passenger_id)
);
create index conversations_passenger_idx on public.conversations (passenger_id);
create index conversations_driver_idx on public.conversations (driver_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  sender_id uuid not null references public.profiles on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  flagged boolean not null default false,
  flag_reasons text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_flagged_idx on public.messages (created_at) where flagged;

alter table public.conversations enable row level security;
alter table public.messages enable row level security;
revoke all on public.conversations, public.messages from anon, authenticated;
grant select on public.conversations, public.messages to authenticated;

create policy conversations_select on public.conversations
  for select to authenticated
  using (passenger_id = (select auth.uid()) or driver_id = (select auth.uid()));
create policy messages_select on public.messages
  for select to authenticated
  using (exists (
    select 1 from public.conversations c
    where c.id = conversation_id and (c.passenger_id = (select auth.uid()) or c.driver_id = (select auth.uid()))
  ));

-- Is the trip visible to this user under the same rules as the trips_select policy (own trip, or active and not women-only unless a verified woman)?
-- The server uses the service role, so this mirrors the policy for an explicit user id.
create function public.can_view_trip(p_user uuid, p_trip uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip
      and (
        t.driver_id = p_user
        or (
          t.status = 'active'
          and (
            not t.women_only
            or coalesce((select p.gender = 'female' and p.verification_status = 'verified' from public.profiles p where p.id = p_user), false)
          )
        )
      )
  );
$$;
revoke all on function public.can_view_trip(uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_view_trip(uuid, uuid) to service_role;

-- Last message of each given conversation (server use; avoids loading whole histories).
create function public.chat_last_messages(p_conversation_ids uuid[])
returns table (conversation_id uuid, body text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (m.conversation_id) m.conversation_id, m.body, m.created_at
  from public.messages m
  where m.conversation_id = any (p_conversation_ids)
  order by m.conversation_id, m.created_at desc, m.id desc;
$$;
revoke all on function public.chat_last_messages(uuid[]) from public, anon, authenticated;
grant execute on function public.chat_last_messages(uuid[]) to service_role;

-- Senders with at least p_min flagged messages in [p_from, p_to].
create function public.chat_flagged_senders(p_from timestamptz, p_to timestamptz, p_min int)
returns table (sender_id uuid, flagged_count bigint, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.sender_id, count(*), max(m.created_at)
  from public.messages m
  where m.flagged and m.created_at >= p_from and m.created_at <= p_to
  group by m.sender_id
  having count(*) >= p_min
  order by count(*) desc, max(m.created_at) desc;
$$;
revoke all on function public.chat_flagged_senders(timestamptz, timestamptz, int) from public, anon, authenticated;
grant execute on function public.chat_flagged_senders(timestamptz, timestamptz, int) to service_role;

-- Realtime: participants receive new messages (RLS applies to the subscriber's JWT). Safe to re-run.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
