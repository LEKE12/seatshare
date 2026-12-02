-- Phase 3 task 9: ratings, reports, ride disputes, admin moderation.
-- All writes go through service-role code; clients only read their own rows (RLS select-only).

-- ---------- ratings ----------

create table public.ratings (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings on delete restrict,
  rater_id uuid not null references public.profiles on delete restrict,
  ratee_id uuid not null references public.profiles on delete restrict,
  stars int not null check (stars between 1 and 5),
  comment text check (char_length(comment) <= 500),
  tags text[] not null default '{}',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (booking_id, rater_id),
  -- Backstop: every tag is from one of the two role lists. rate_booking enforces the rater's own list.
  check (tags <@ array['On time', 'Safe driving', 'Clean car', 'Friendly', 'Late', 'Unsafe driving', 'Rude',
                       'Polite', 'No-show']::text[])
);
create index ratings_ratee_idx on public.ratings (ratee_id);
alter table public.ratings enable row level security;
revoke insert, update, delete, truncate on public.ratings from anon, authenticated;
create policy ratings_select on public.ratings for select to authenticated
  using (rater_id = (select auth.uid()) or ratee_id = (select auth.uid()) or (select public.is_admin()));

-- ---------- reports ----------

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles on delete cascade,
  reported_user_id uuid not null references public.profiles on delete cascade,
  booking_id uuid references public.bookings on delete restrict,
  conversation_id uuid references public.conversations on delete set null,
  reason text not null check (reason in ('safety', 'harassment', 'off_app_payment', 'no_show', 'fake_profile', 'other')),
  details text check (char_length(details) <= 1000),
  is_dispute boolean not null default false,
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolution text,
  resolved_by uuid references public.profiles on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index reports_open_idx on public.reports (created_at desc) where status = 'open';
alter table public.reports enable row level security;
revoke insert, update, delete, truncate on public.reports from anon, authenticated;
create policy reports_select on public.reports for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_admin()));

-- ---------- disputes ----------

alter table public.bookings
  add column dispute_outcome text check (dispute_outcome in ('release', 'refund_seat', 'refund_all')),
  add column dispute_resolved_at timestamptz;

-- ---------- profile_stats ----------

-- A plain view runs with its owner's rights and would bypass ratings RLS, so clients get no access at all:
-- it is read only by search_trips / instance_detail (security definer) and by service-role code.
create view public.profile_stats as
select p.id as user_id,
       (select round(avg(r.stars), 1)::numeric(2, 1) from public.ratings r where r.ratee_id = p.id) as rating_avg,
       (select count(*)::int from public.ratings r where r.ratee_id = p.id) as rating_count,
       ((select count(*) from public.bookings b where b.passenger_id = p.id and b.status = 'completed')
        + (select count(*) from public.bookings b
             join public.trip_instances i on i.id = b.trip_instance_id
             join public.trips t on t.id = i.trip_id
           where t.driver_id = p.id and b.status = 'completed'))::int as trips_count
from public.profiles p;
revoke all on public.profile_stats from public, anon, authenticated;
grant select on public.profile_stats to service_role;

-- ---------- search with rating and trips ----------

drop function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz);
create function public.search_trips(
  p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8,
  p_window_start timestamptz, p_window_end timestamptz, p_radius_m int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_women_drivers_only boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean,
  rating_avg numeric(2,1), trips_count int
)
language sql stable security definer set search_path = '' as $$
  with origin as (select extensions.st_setsrid(extensions.st_makepoint(p_from_lng, p_from_lat), 4326)::extensions.geography as g),
       dest as (select extensions.st_setsrid(extensions.st_makepoint(p_to_lng, p_to_lat), 4326)::extensions.geography as g)
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride,
         st.rating_avg, coalesce(st.trips_count, 0)
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  left join public.profile_stats st on st.user_id = t.driver_id
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id
      and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
  ) live
  cross join lateral (
    select count(*)::int as n from public.driver_strikes ds
    where ds.driver_id = t.driver_id
      and ds.created_at > p_now - make_interval(days => (select ps.strike_window_days from public.policy_settings ps where ps.id = 1))
  ) strikes_30d
  cross join origin o
  cross join dest d
  cross join lateral (
    select s.* from public.trip_stops s
    where s.trip_id = t.id and extensions.st_dwithin(s.location, o.g, p_radius_m)
    order by extensions.st_distance(s.location, o.g), s.position limit 1
  ) pu
  cross join lateral (
    select s.* from public.trip_stops s
    where s.trip_id = t.id and s.position > pu.position and extensions.st_dwithin(s.location, d.g, p_radius_m)
    order by extensions.st_distance(s.location, d.g), s.position limit 1
  ) dr
  where i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.departure_at + make_interval(mins => pu.minutes_from_start) between p_window_start and p_window_end
    and i.seats_offered - live.n > 0
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false))
    and (not coalesce(p_women_drivers_only, false) or dp.gender = 'female')
  order by strikes_30d.n asc, 7, 1;
$$;
revoke all on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  to service_role;

drop function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz);
create function public.instance_detail(
  p_instance uuid, p_pickup_position int, p_dropoff_position int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean,
  rating_avg numeric(2,1), trips_count int
)
language sql stable security definer set search_path = '' as $$
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride,
         st.rating_avg, coalesce(st.trips_count, 0)
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  left join public.profile_stats st on st.user_id = t.driver_id
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id
      and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
  ) live
  join public.trip_stops pu on pu.trip_id = t.id and pu.position = p_pickup_position
  join public.trip_stops dr on dr.trip_id = t.id and dr.position = p_dropoff_position
  where i.id = p_instance
    and dr.position > pu.position
    and i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.seats_offered > 0
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false));
$$;
revoke all on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) to service_role;

-- ---------- rate_booking ----------

-- One rating per rater per booking. The passenger rates the driver (completed bookings); the driver rates the passenger
-- (completed or no_show). Errors: NOT_PARTICIPANT, NOT_RATABLE, WINDOW_CLOSED, BAD_TAGS, BAD_STARS, ALREADY_RATED.
create function public.rate_booking(p_rater uuid, p_booking uuid, p_stars int, p_comment text, p_tags text[], p_now timestamptz)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_ended timestamptz;
  v_ratee uuid;
  v_allowed text[];
  v_window int;
  v_id uuid;
begin
  select b.passenger_id, b.status, b.no_show_at, i.ended_at, t.driver_id into v_b
    from public.bookings b
    join public.trip_instances i on i.id = b.trip_instance_id
    join public.trips t on t.id = i.trip_id
    where b.id = p_booking;
  if not found then raise exception 'NOT_PARTICIPANT'; end if;
  v_driver := v_b.driver_id;
  if p_rater = v_b.passenger_id then
    v_ratee := v_driver;
    v_allowed := array['On time', 'Safe driving', 'Clean car', 'Friendly', 'Late', 'Unsafe driving', 'Rude'];
    if v_b.status <> 'completed' then raise exception 'NOT_RATABLE'; end if;
  elsif p_rater = v_driver then
    v_ratee := v_b.passenger_id;
    v_allowed := array['On time', 'Polite', 'Late', 'Rude', 'No-show'];
    if v_b.status not in ('completed', 'no_show') then raise exception 'NOT_RATABLE'; end if;
  else
    raise exception 'NOT_PARTICIPANT';
  end if;
  v_ended := coalesce(v_b.ended_at, v_b.no_show_at);
  if v_ended is null then raise exception 'NOT_RATABLE'; end if;
  select rating_window_days into v_window from public.policy_settings where id = 1;
  if p_now > v_ended + make_interval(days => v_window) then raise exception 'WINDOW_CLOSED'; end if;
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'BAD_STARS'; end if;
  if not (coalesce(p_tags, '{}') <@ v_allowed) then raise exception 'BAD_TAGS'; end if;
  begin
    insert into public.ratings (booking_id, rater_id, ratee_id, stars, comment, tags, created_at)
      values (p_booking, p_rater, v_ratee, p_stars, nullif(p_comment, ''), coalesce(p_tags, '{}'), p_now)
      returning id into v_id;
  exception when unique_violation then
    raise exception 'ALREADY_RATED';
  end;
  return v_id;
end;
$$;
revoke all on function public.rate_booking(uuid, uuid, int, text, text[], timestamptz) from public, anon, authenticated;
grant execute on function public.rate_booking(uuid, uuid, int, text, text[], timestamptz) to service_role;

-- ---------- report_problem ----------

-- The passenger disputes a finished ride: locks the booking, sets disputed_at (the release job then skips it) and files a report.
-- Errors: NOT_YOURS (not the passenger's, or not completed / not_boarded), WINDOW_CLOSED (past problem_window_minutes of the
-- end, or already released), ALREADY_REPORTED (a dispute is open, or was resolved).
create function public.report_problem(p_passenger uuid, p_booking uuid, p_details text, p_now timestamptz)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_ended timestamptz;
  v_window int;
  v_id uuid;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.passenger_id <> p_passenger or v_b.status not in ('completed', 'not_boarded') then
    raise exception 'NOT_YOURS';
  end if;
  select t.driver_id, i.ended_at into v_driver, v_ended
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
  select problem_window_minutes into v_window from public.policy_settings where id = 1;
  if v_ended is null or v_b.released_at is not null or p_now > v_ended + make_interval(mins => v_window) then
    raise exception 'WINDOW_CLOSED';
  end if;
  if v_b.disputed_at is not null or v_b.dispute_resolved_at is not null then raise exception 'ALREADY_REPORTED'; end if;
  update public.bookings set disputed_at = p_now where id = p_booking;
  insert into public.reports (reporter_id, reported_user_id, booking_id, reason, details, is_dispute, created_at)
    values (p_passenger, v_driver, p_booking, 'other', p_details, true, p_now)
    returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.report_problem(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.report_problem(uuid, uuid, text, timestamptz) to service_role;

-- ---------- resolve_dispute ----------

-- Admin-only. Clears disputed_at and records the outcome.
--  release:      nothing else (the release job pays the driver).
--  refund_seat:  refund the booking's seat. Not yet released: Dr driver_payable / Cr refund_payable, and released_at is set so
--                nothing is ever released for it. Released: Dr driver_available (driver_id) / Cr refund_payable (may leave the
--                driver's available balance negative, which blocks payouts until earnings cover it).
--  refund_all:   as refund_seat plus the booking fee: Dr platform_fees / Cr refund_payable.
-- One balanced transaction per resolution. Errors: NOT_ADMIN, BAD_OUTCOME, NOT_DISPUTED (also a second resolve).
create function public.resolve_dispute(p_booking uuid, p_admin uuid, p_outcome text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_seat bigint := 0;
  v_fee bigint := 0;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  if not coalesce((select is_admin from public.profiles where id = p_admin), false) then raise exception 'NOT_ADMIN'; end if;
  if p_outcome is null or p_outcome not in ('release', 'refund_seat', 'refund_all') then raise exception 'BAD_OUTCOME'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.disputed_at is null then raise exception 'NOT_DISPUTED'; end if;
  select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = v_b.trip_instance_id;

  if p_outcome <> 'release' then
    if v_b.released_at is null then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_seat from public.ledger_entries
        where booking_id = p_booking and account = 'driver_payable';
    else
      -- What was released to the driver for this booking and is still counted as theirs.
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_seat from public.ledger_entries
        where booking_id = p_booking and driver_id = v_driver and account = 'driver_available';
    end if;
    if v_seat < 0 then v_seat := 0; end if;
    if p_outcome = 'refund_all' then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
        where booking_id = p_booking and account = 'platform_fees';
      if v_fee < 0 then v_fee := 0; end if;
    end if;
    if v_seat + v_fee > 0 then
      if v_seat > 0 then
        insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
          values (v_txn, case when v_b.released_at is null then 'driver_payable' else 'driver_available' end,
                  v_driver, p_booking, v_b.payment_id, v_seat);
      end if;
      if v_fee > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, debit_kobo)
          values (v_txn, 'platform_fees', p_booking, v_b.payment_id, v_fee);
      end if;
      insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
        values (v_txn, 'refund_payable', p_booking, v_b.payment_id, v_seat + v_fee);
      select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
        from public.ledger_entries where txn_id = v_txn;
      if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    end if;
  end if;

  update public.bookings
    set disputed_at = null, dispute_outcome = p_outcome, dispute_resolved_at = p_now,
        released_at = case when p_outcome <> 'release' and released_at is null then p_now else released_at end
    where id = p_booking;
  update public.reports
    set status = 'resolved', resolution = 'dispute:' || p_outcome, resolved_by = p_admin, resolved_at = p_now
    where booking_id = p_booking and is_dispute and status = 'open';
  insert into public.admin_audit_log (admin_id, action, target_id, details)
    values (p_admin, 'dispute_resolved', p_booking,
            jsonb_build_object('outcome', p_outcome, 'seat_refunded_kobo', v_seat, 'fee_refunded_kobo', v_fee));
end;
$$;
revoke all on function public.resolve_dispute(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.resolve_dispute(uuid, uuid, text, timestamptz) to service_role;
