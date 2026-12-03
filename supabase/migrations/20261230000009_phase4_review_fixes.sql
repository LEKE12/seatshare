-- Phase 4 final review fixes.
--   I-1  A passenger cancel the company will be charged for keeps holding the monthly cap and the prepaid reservation.
--   I-2  Company RLS helpers return nothing for a paused or removed account, and only list active companies.
--   I-3  anonymise_user also deletes the user's work-email join codes and scrubs the address from invites they accepted
--        (scripts/delete-user-core.ts now anonymises company members and inviters instead of hard-deleting them).
-- Every function is redefined from its latest body; grants are restated unchanged.

-- ---------- I-1: what the company is committed to pay for a booking ----------
--
-- INVARIANT (shared by _subsidy_charged, _subsidy_share and this function): the monthly cap and the prepaid reservation hold
-- exactly what release will charge the company. Any change to which statuses release charges, or how much, must change
-- _subsidy_committed with it.
--
--   subsidy 0                                  → 0
--   cancelled_by_passenger, released           → subsidy_released_kobo (what the ledger posted at release)
--   cancelled_by_passenger, not yet released   → _subsidy_share for the stored cancel tier and the driver_payable balance
--                                                (0 for a full refund; the same figure release_booking will post)
--   charged per _subsidy_charged               → subsidy_kobo
--   anything else                              → 0
create function public._subsidy_committed(p_b public.bookings, p_now timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select case
    when p_b.subsidy_kobo <= 0 then 0
    when p_b.status = 'cancelled_by_passenger' and p_b.released_at is not null then p_b.subsidy_released_kobo
    when p_b.status = 'cancelled_by_passenger' then
      public._subsidy_share(p_b.status, p_b.seat_price_kobo, p_b.subsidy_kobo,
        coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
                  where l.booking_id = p_b.id and l.account = 'driver_payable'), 0)::bigint,
        p_b.cancel_refund_tier)
    when public._subsidy_charged(p_b.status, p_b.hold_expires_at, p_now) then p_b.subsidy_kobo
    else 0
  end::bigint;
$$;
revoke all on function public._subsidy_committed(public.bookings, timestamptz) from public, anon, authenticated;
grant execute on function public._subsidy_committed(public.bookings, timestamptz) to service_role;
comment on function public._subsidy_committed(public.bookings, timestamptz) is
  'What the company is committed to pay for a booking. The cap and the prepaid reservation hold what release will charge.';

-- Redefined from 20261230000004_subsidy_booking.sql. Sums _subsidy_committed instead of subsidy_kobo per _subsidy_charged.
create or replace function public.company_subsidy_used_at(p_company uuid, p_user uuid, p_month text, p_now timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(public._subsidy_committed(b, p_now)), 0)::bigint
  from public.bookings b join public.trip_instances i on i.id = b.trip_instance_id
  where b.company_id = p_company and b.passenger_id = p_user and b.subsidy_kobo > 0
    and to_char(i.departure_at at time zone 'Africa/Lagos', 'YYYY-MM') = p_month;
$$;

-- Redefined from 20261230000004_subsidy_booking.sql. The reservation is _subsidy_committed of every unreleased booking
-- (after release the company_prepaid balance itself carries what was posted).
create or replace function public.company_prepaid_available_at(p_company uuid, p_now timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select (
    coalesce((select sum(credit_kobo - debit_kobo) from public.ledger_entries
              where account = 'company_prepaid' and company_id = p_company), 0)
    - coalesce((select sum(public._subsidy_committed(b, p_now)) from public.bookings b
                where b.company_id = p_company and b.subsidy_kobo > 0 and b.released_at is null), 0)
  )::bigint;
$$;

-- Redefined from 20261230000007_reports.sql. Only change: an unreleased booking shows _subsidy_committed, so a late
-- passenger cancel shows the share the company will be charged (the same rule as the cap and the reservation).
create or replace function public.company_rides_report(p_company uuid, p_month text, p_now timestamptz)
returns table (
  booking_id uuid, passenger_id uuid, staff_name text, departure_at timestamptz, route text,
  seat_kobo bigint, company_paid_kobo bigint, staff_paid_kobo bigint, status text, is_ride boolean
)
language sql stable security definer set search_path = '' as $$
  select b.id, b.passenger_id,
    btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
    i.departure_at,
    coalesce(pu.name, '') || ' → ' || coalesce(dr.name, ''),
    b.seat_price_kobo::bigint,
    (case
       when b.released_at is not null then
         coalesce((select sum(l.debit_kobo - l.credit_kobo) from public.ledger_entries l
                   where l.booking_id = b.id and l.account in ('company_prepaid', 'company_receivable')), 0)
       else public._subsidy_committed(b, p_now)
     end)::bigint,
    (case when b.status = 'refund_due' then 0 else
       greatest(0, b.seat_price_kobo - b.subsidy_kobo
         - coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
                     where l.booking_id = b.id and l.account = 'refund_payable'), 0))
     end)::bigint,
    b.status,
    b.status in ('requested', 'confirmed', 'boarded', 'not_boarded', 'completed', 'no_show')
  from public.bookings b
  join public.trip_instances i on i.id = b.trip_instance_id
  join public.profiles p on p.id = b.passenger_id
  left join public.trip_stops pu on pu.trip_id = i.trip_id and pu.position = b.pickup_position
  left join public.trip_stops dr on dr.trip_id = i.trip_id and dr.position = b.dropoff_position
  where b.company_id = p_company
    and b.status not in ('pending_payment', 'expired', 'payment_failed')
    and to_char(i.departure_at at time zone 'Africa/Lagos', 'YYYY-MM') = p_month;
$$;

revoke all on function public.company_subsidy_used_at(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.company_subsidy_used_at(uuid, uuid, text, timestamptz) to service_role;
revoke all on function public.company_prepaid_available_at(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.company_prepaid_available_at(uuid, timestamptz) to service_role;
revoke all on function public.company_rides_report(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.company_rides_report(uuid, text, timestamptz) to service_role;

-- ---------- I-2: company RLS follows account and company status ----------
-- Redefined from 20261230000001_companies.sql. Like is_admin() (20261220000014): a paused or removed account reads nothing
-- through these helpers, and a suspended company is not listed. The app reads company data with the service role, so only
-- direct API reads change.
create or replace function public._my_company_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.company_id
    from public.company_members m
    join public.profiles p on p.id = m.user_id and p.status = 'active'
    join public.companies c on c.id = m.company_id and c.status = 'active'
    where m.user_id = auth.uid() and m.status = 'active';
$$;
create or replace function public._my_admin_company_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.company_id
    from public.company_members m
    join public.profiles p on p.id = m.user_id and p.status = 'active'
    join public.companies c on c.id = m.company_id and c.status = 'active'
    where m.user_id = auth.uid() and m.status = 'active' and m.role = 'admin';
$$;
revoke all on function public._my_company_ids() from public, anon;
revoke all on function public._my_admin_company_ids() from public, anon;
grant execute on function public._my_company_ids() to authenticated, service_role;
grant execute on function public._my_admin_company_ids() to authenticated, service_role;

-- The own-row clause of company_members_select also follows the rule: a member reads their own row only while their account
-- and company are active and the membership is live.
drop policy company_members_select on public.company_members;
create policy company_members_select on public.company_members for select to authenticated
  using ((user_id = (select auth.uid()) and company_id in (select public._my_company_ids()))
    or company_id in (select public._my_admin_company_ids())
    or public.is_admin());

-- ---------- I-3: anonymise_user ----------
-- Redefined from 20261230000002_joining.sql (the latest body). Also deletes the user's work-email join codes (they hold the
-- address in plain text) and scrubs the address from invites the user accepted.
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
  delete from public.company_email_codes where user_id = p_user;
  update public.company_invites set email = 'removed' where accepted_by = p_user;
  update public.company_members set status = 'removed', removed_at = p_now where user_id = p_user and status = 'active';
  perform public.stop_user_trips(p_user, p_now);
end;
$$;
revoke all on function public.anonymise_user(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.anonymise_user(uuid, timestamptz) to service_role;

-- ---------- review minor 1: staff see only their company's identity through the API ----------
-- The fee, billing mode, invite code and warning timestamp are the company's terms with the platform. The app reads them with
-- the service role (company portal, platform admin), so authenticated API reads are limited to the identity columns.
revoke select on public.companies from authenticated;
grant select (id, name, status) on public.companies to authenticated;
